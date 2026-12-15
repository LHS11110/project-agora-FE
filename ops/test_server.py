import http.client
import json
import threading
import unittest
from unittest.mock import patch

import server as ops


class AdminTest(unittest.TestCase):
    def test_auth_and_host(self):
        with ops.ThreadingHTTPServer(('127.0.0.1',0),ops.Handler) as server:
            server.address='127.0.0.1:'+str(server.server_port)
            server.auth=b'Bearer test'
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                for headers,status in [({},403),({'Authorization':'Bearer test','Host':'foreign.invalid'},403),
                    ({'Authorization':'Bearer test','Origin':'https://other.invalid'},403),
                    ({'Authorization':'Bearer test'},200)]:
                    conn=http.client.HTTPConnection(server.address)
                    conn.request('POST','/overview','{}',headers)
                    self.assertEqual(conn.getresponse().status,status)
                    conn.close()
            finally:
                server.shutdown()

    def test_traffic(self):
        row=dict(source='agora_ops',method='GET',route='api',status=200,at='now',seconds=1,out=20)
        logs='\n'.join(json.dumps(dict(row,upstream=node,**{'in':2})) for node in ['a','a','a, b'])
        data=ops.traffic('not json\n'+logs)
        self.assertEqual(data['nodes'][0],dict(node='a',requests=2,bytes=44,share=66.67))

    def test_no_arbitrary_docker(self):
        with patch.object(ops,'inventory',return_value={'x':dict(name='box',project='agora-test',service='a',state='running')}),patch.object(ops,'run') as run:
            with self.assertRaises(ValueError):ops.mutate(dict(op='stop',id='x',confirm='box'))
            with patch.object(ops,'templates',{'agora-test/a':None}):
                for op in ['delete','update','exec','rm']:
                    with self.assertRaises(ValueError):ops.mutate(dict(op=op,id='x',confirm='box'))
                with self.assertRaises(ValueError):ops.mutate(dict(op='stop',id='x',confirm='wrong'))
                run.assert_not_called()
