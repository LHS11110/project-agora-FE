"""Operator-only local console. No shell strings or client-supplied Docker/Compose parameters."""
from collections import Counter, deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time

HERE = Path(__file__).resolve().parent
STATE = Path('/var/lib/agora-runtime/canvases')
NAME = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,90}')
actions = threading.Lock()
history = deque(maxlen=360)
audit = deque(maxlen=500)
current = {}
templates = {}
previous = None


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def run(*args, timeout=12):
    proc = subprocess.run(args, capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL)
    if proc.returncode:
        # Do not inadvertently expose environment interpolation or registry credentials.
        raise ValueError(f'{args[0]} {args[1]} failed ({proc.returncode})')
    return proc.stdout.decode(errors='replace')


def docker_rows(*args):
    return [json.loads(line) for line in run('docker', *args, '--format', '{{json .}}').splitlines() if line]


def inventory():
    fields = ['ID','Names','Image','State','Status','Ports']
    parts = ['"'+k+'":{{json .'+k+'}}' for k in fields]
    parts.extend('"'+k+'":{{json (.Label "com.docker.compose.'+k+'")}}' for k in ['project','service'])
    rows = [json.loads(row) for row in run('docker','ps','-a','--no-trunc','--format','{'+','.join(parts)+'}').splitlines()]
    result = {}
    for r in rows:
        if not r['Names'].startswith(('agora-', 'project-agora-')):
            continue
        project = r['project']
        if not project.startswith(('agora-', 'project-agora-')):
            continue
        result[r['ID']] = dict(name=r['Names'], project=project, image=r['Image'], state=r['State'],
                               status=r['Status'], ports=r['Ports'], service=r['service'])
    return result


def load_templates(path):
    if not path:
        return {}
    config = json.loads(Path(path).read_text())
    result = {}
    for item in config:
        project, service = item['project'], item['service']
        if not all(NAME.fullmatch(n) for n in [project, service]) or not project.startswith(('agora-', 'project-agora-')):
            raise ValueError('Invalid template')
        cmd = ['docker', 'compose', '-p', project]
        if item.get('envFile'):
            cmd += ['--env-file', str(Path(item['envFile']).resolve(strict=True))]
        if not item['files']:
            raise ValueError('Missing compose file')
        for file in item['files']:
            cmd += ['-f', str(Path(file).resolve(strict=True))]
        if service not in run(*cmd, 'config', '--services').splitlines():
            raise ValueError('Unknown service')
        result[project+'/'+service] = (cmd, project, service)
    return result


def mutate(data):
    op, key = data.get('op'), data.get('id')
    if not isinstance(key, str) or not isinstance(op, str):
        raise ValueError('Invalid request')
    with actions:
        rows = inventory()
        if op == 'create':
            if key not in templates:
                raise ValueError('Not an approved service')
            cmd, project, service = templates[key]
            if any(r['project']==project and r['service']==service for r in rows.values()):
                raise ValueError('Already exists')
            command = [*cmd, 'up', '-d', '--no-deps', '--no-recreate', '--no-build', service]
            name = key
        else:
            if key not in rows:
                raise ValueError('Refresh the container list')
            row = rows[key]
            name = row['name']
            if row['project']+'/'+row['service'] not in templates:
                raise ValueError('Read-only service')
            if op in ('start','stop','restart'):
                command = ['docker',op,key]
            elif op == 'delete' and row['state'] in ('exited','created','dead'):
                command = ['docker','rm',key]
            elif op == 'update':
                cpu, memory = data.get('cpu'), data.get('memory')
                if type(cpu) not in (float,int) or not 0.1 <= cpu <= 128 or type(memory) is not int or not 64 <= memory <= 524288:
                    raise ValueError('CPU 0.1–128, memory 64–524288 MiB')
                command = ['docker','update','--cpus',str(cpu),'--memory',str(memory)+'m','--memory-swap',str(memory)+'m',key]
            else:
                raise ValueError('Stop the container before deletion or check the command')
        if data.get('confirm') != name:
            raise ValueError('Confirmation mismatch')
        try:
            run(*command, timeout=90)
        except Exception:
            audit.appendleft([stamp(),op,name,'error'])
            raise
        audit.appendleft([stamp(),op,name,'ok'])
        return {'ok': True}


def host_metrics():
    global previous
    ticks = list(map(int, Path('/proc/stat').read_text().splitlines()[0].split()[1:9]))
    net = [line.split(':')[1].split() for line in Path('/proc/net/dev').read_text().splitlines()[2:]
           if line.split(':')[0].strip() != 'lo']
    now = (time.monotonic(), sum(ticks), ticks[3]+ticks[4],
           sum(int(n[0]) for n in net), sum(int(n[8]) for n in net))
    old, previous = previous, now
    mem = {r.split(':')[0]:int(r.split()[1])*1024 for r in Path('/proc/meminfo').read_text().splitlines()}
    total, used, _ = shutil.disk_usage('/')
    result = dict(at=stamp(), disk=used, diskTotal=total, memory=mem['MemTotal']-mem['MemAvailable'],
                  memoryTotal=mem['MemTotal'],rx=now[3],tx=now[4])
    if old:
        result['cpu'] = round(100*(1-(now[2]-old[2])/max(1,now[1]-old[1])),2)
        for name,index in [('rxRate',3),('txRate',4)]:
            result[name] = max(0,int((now[index]-old[index])/(now[0]-old[0])))
    return result


def runtime_ids():
    try:
        return sorted(int(p.name) for p in STATE.iterdir() if p.name.isdecimal() and p.is_dir())
    except PermissionError:
        units = run('systemctl','list-units','agora-runtime@*.service','--no-legend','--plain')
        return sorted(int(i) for i in re.findall(r'agora-runtime@(\d+)\.service',units))


def vm_metrics(vm):
    if type(vm) is not int or vm not in runtime_ids():
        raise ValueError('Invalid runtime')
    if not os.access('/run/agora-runtime/manager.sock',os.W_OK):
        props = run('systemctl','show',f'agora-runtime@{vm}.service',
            '-p','ActiveState,SubState,ActiveEnterTimestamp,CPUUsageNSec,MemoryCurrent,MemoryPeak,MemoryMax,TasksCurrent,IPIngressBytes,IPEgressBytes,IOReadBytes,IOWriteBytes')
        return {'vm':'systemd · 관리자 소켓 권한이 없어 호스트 지표만 표시합니다.',
                'host':dict(line.split('=',1) for line in props.splitlines() if '=' in line)}
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.settimeout(15)
        sock.connect('/run/agora-runtime/manager.sock')
        sock.sendall(json.dumps(dict(action='metrics',canvasId=vm,request=dict(detail=True))).encode()+b'\n')
        return json.loads(sock.makefile('rb').readline(4_000_000))


def traffic(log):
    entries, counts, volume = [], Counter(), Counter()
    for line in log.splitlines():
        try:
            row = json.loads(line)
            if not isinstance(row,dict) or row.get('source')!='agora_ops':
                continue
            target = row['upstream'].split(', ')[-1]
            size = int(row['in'])+int(row['out'])
            entries.append({k:row[k] for k in ('at','method','route','status','seconds','upstream','in','out')})
            counts[target] += 1
            volume[target] += size
        except (KeyError,ValueError,TypeError,AttributeError):
            continue
    return dict(requests=entries[-250:][::-1], nodes=[dict(node=k,requests=v,bytes=volume[k],
        share=round(v*100/len(entries),2)) for k,v in counts.most_common()])


def collect():
    global current
    data = dict(host=host_metrics(), errors=[], rows={}, templates=list(templates), vms=[], events=[], requests=[],nodes=[])
    try:
        data['vms'] = runtime_ids()
    except (OSError,ValueError,subprocess.SubprocessError):
        data['errors'].append('VM 상태 디렉터리를 읽을 수 없습니다.')
    try:
        rows = inventory()
        data['rows'] = rows
        ids = [key for key,row in rows.items() if row['state']=='running']
        if ids:
            for stat in docker_rows('stats','--no-stream','--no-trunc',*ids):
                if stat['ID'] in rows:
                    rows[stat['ID']]['usage'] = {k:stat.get(k) for k in ['CPUPerc','MemUsage','NetIO','BlockIO','PIDs']}
        if any(row['name']=='agora-nginx' for row in rows.values()):
            data.update(traffic(run('docker','logs','--tail','2000','agora-nginx')))
        since = int(time.time())-3600
        events = docker_rows('events','--filter','type=container','--since',str(since),'--until',str(int(time.time())))
        for row in events:
            actor = row.get('Actor',{}).get('Attributes',{})
            name = actor.get('name','')
            if name.startswith(('agora-','project-agora-')) and row.get('Action') in ('create','start','stop','die','restart','update','destroy','oom','kill'):
                data['events'].append([row['time'],name,row['Action']])
    except (OSError,ValueError,subprocess.SubprocessError) as exc:
        data['errors'].append('Docker 수집 실패 · '+type(exc).__name__)
    history.appendleft(dict(**data['host'],containers={v['name']:v['usage'] for v in data['rows'].values() if v.get('usage')}))
    current = data


def poll():
    while True:
        collect()
        time.sleep(10)


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value, mime='application/json'):
        raw = value if isinstance(value,bytes) else json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Length',str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def trusted(self):
        return self.headers.get('Host') == self.server.address and self.headers.get('Origin','http://'+self.server.address)=='http://'+self.server.address

    def do_GET(self):
        files={'/':('index.html','text/html; charset=utf-8'),'/admin.js':('admin.js','text/javascript'),'/style.css':('style.css','text/css')}
        if not self.trusted() or self.path not in files:
            return self.reply(403,{})
        file,mime=files[self.path]
        self.reply(200,(HERE/file).read_bytes(),mime)

    def do_POST(self):
        supplied=self.headers.get('Authorization','').encode()
        if not self.trusted() or not secrets.compare_digest(supplied, self.server.auth):
            return self.reply(403,{'error':'인증 실패'})
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=4096:
                raise ValueError('Invalid request size')
            data=json.loads(self.rfile.read(size))
            if not isinstance(data,dict):
                raise ValueError('Invalid body')
            if self.path=='/overview':
                out=dict(current,audit=list(audit))
            elif self.path=='/history':
                out=list(history)
            elif self.path=='/vm':
                out=vm_metrics(data.get('id'))
            elif self.path=='/change':
                out=mutate(data)
            else:
                return self.reply(404,{})
        except (ValueError,OSError,subprocess.SubprocessError) as e:
            return self.reply(400,{'error':str(e) if isinstance(e,ValueError) else type(e).__name__})
        self.reply(200,out)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--templates')
    parser.add_argument('--port',type=int,default=9180)
    args=parser.parse_args()
    templates=load_templates(args.templates)
    token=os.environ.get('AGORA_OPS_TOKEN') or secrets.token_urlsafe(32)
    if len(token)<32 or not token.isascii():
        raise SystemExit('Use a strong ASCII token of at least 32 characters')
    server=ThreadingHTTPServer(('127.0.0.1',args.port),Handler)
    server.address='127.0.0.1:'+str(server.server_port)
    server.auth=('Bearer '+token).encode()
    print('http://'+server.address,flush=True)
    if not os.environ.get('AGORA_OPS_TOKEN'):
        if not os.isatty(1):
            raise SystemExit('Set AGORA_OPS_TOKEN or use an interactive terminal')
        print('Session token:',token)
    threading.Thread(target=poll,daemon=True).start()
    server.serve_forever()
