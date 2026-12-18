# 캔버스에서 Kubernetes 사용하기

캔버스의 Deployment, Service, Pod 객체는 실제 Kubernetes 클러스터의 해당 리소스를 하나씩 관리합니다. 캔버스마다 전용 네임스페이스 `agora-canvas-<캔버스 번호>`를 쓰고, 캔버스 VM의 컨테이너(Podman)와는 따로 동작합니다. 서버에 클러스터를 연결하기 전에는 사용할 수 없습니다.

## 사용 방법

1. 도구 패널의 **Kubernetes**에서 Deployment를 놓고, 연결 도구로 이미지 객체와 잇습니다. 레지스트리 이미지만 쓸 수 있습니다.
2. **설정**에서 시작 명령, 환경 변수, 앱 포트를 정하고 **배포**를 누릅니다. 앱 포트를 넣으면 그 포트가 열린 Pod만 준비된 것으로 봅니다.
3. 육각형 하나가 실제 Pod 하나입니다.
   - **+ / −**: Pod 수를 0~12개로 바꿉니다.
   - **Pod 누르기**: 상태, IP, 실행되지 않는 이유를 보고 로그를 읽습니다. **Pod 삭제**를 누르면 클러스터가 새 Pod로 채웁니다.
   - **순차 재시작**: 요청을 계속 받으면서 Pod를 차례로 바꿉니다.
4. Service를 놓고 Deployment나 Pod에 이은 뒤 **서비스 만들기**를 누릅니다. 받는 Pod가 표시되고, **GET 요청**으로 응답을 확인할 수 있습니다. 같은 캔버스의 Pod는 `http://<서비스 이름>:<포트>`로 접속합니다.
5. 설정이나 연결을 바꾸면 객체에 "적용하면 반영됩니다"가 표시됩니다. **적용**을 누르면 Deployment는 순차적으로 바뀌고, 새 버전이 준비되지 않으면 이전 Pod가 계속 요청을 받습니다.

Pod 객체는 하나만 실행하며, 지워져도 다시 만들지 않습니다.

**알아 둘 점**

- 이미지는 root가 아닌 UID/GID 10001로 실행됩니다. 예를 들어 `nginx` 대신 `nginxinc/nginx-unprivileged`를 쓰세요.
- Pod는 같은 캔버스의 Pod와 DNS에만 연결됩니다. 다른 캔버스와 인터넷에는 연결되지 않으며, Service는 클러스터 안에서만 열립니다(ClusterIP).
- 변경하려면 객체의 같은 그룹에 쓰기와 실행 권한이 모두 있어야 합니다. 상태 갱신과 로그, GET 요청에는 실행 권한만 필요합니다.
- 일반 설정에 비밀 값을 넣지 마세요. 환경 변수는 캔버스 객체에 저장됩니다.
- 객체를 지우면 실행 권한이 있는 참가자의 화면에서 약 5초 뒤 클러스터에서도 지웁니다. 그 전에 실행 취소하면 유지됩니다.
- 컨테이너 객체의 **Kubernetes** 버튼으로 만든 배포도 그대로 쓸 수 있고, Service를 이을 수 있습니다.

## 운영자 설정 1: 같은 서버의 클러스터

project-agora-BE 루트에서 k3s 한 대를 띄우고 Spring에 연결합니다. 캔버스의 네임스페이스와 1시간짜리 토큰은 처음 쓸 때 자동으로 만들고 20분마다 갱신합니다.

```bash
docker compose -f kubernetes/local/compose.yml up -d --wait
docker compose --project-name agora-backend --env-file .env \
  -f docker-compose.backend.yml -f docker-compose.kubernetes-local.yml \
  up -d --no-deps --wait spring
```

이후 Spring을 다시 만들 때도 두 파일을 함께 지정해야 연결이 유지됩니다. 브로커(C++)와 프런트엔드도 이 기능이 들어간 버전이어야 합니다.

| 변수 | 기본값 | 뜻 |
|---|---|---|
| `AGORA_KUBE_MEMORY`, `AGORA_KUBE_CPUS` | `4g`, `4` | 클러스터 전체가 쓸 수 있는 자원 |
| `AGORA_KUBE_REGISTRIES` | `docker.io` | 허용할 이미지 레지스트리(쉼표로 구분) |

- 클러스터는 privileged 컨테이너이며 사용자의 이미지를 **이 서버의 커널에서** 실행합니다. root와 추가 권한은 막지만 캔버스 VM보다 격리가 약합니다. 신뢰할 수 없는 사용자에게 열 때는 별도 서버의 클러스터를 쓰세요.
- 관리자 인증 정보는 `agora-kubernetes-access` 컨테이너에만 있습니다. Spring에는 캔버스별 토큰만 읽기 전용으로 전달됩니다.
- 캔버스를 삭제하면 네임스페이스도 지웁니다.
- 중지: `docker compose -f kubernetes/local/compose.yml down`. 배포 내용은 볼륨에 남습니다.

## 운영자 설정 2: 별도 클러스터

대상 클러스터와 kubectl 컨텍스트를 확인한 뒤 project-agora-BE 루트에서 실행합니다. 42를 실제 캔버스 번호로 바꾸세요.

```bash
set -eu
CANVAS_ID=42
export AGORA_KUBE_API=https://kube.internal:6443
export AGORA_KUBE_REGISTRIES=docker.io
export AGORA_KUBE_CREDENTIALS=/etc/agora/kube
sed "s/CANVAS_ID/${CANVAS_ID}/g" kubernetes/canvas.yaml | kubectl apply -f -
sudo install -d -m 0750 -g 10001 "$AGORA_KUBE_CREDENTIALS"
sudo install -m 0640 -g 10001 /path/to/cluster-ca.crt "$AGORA_KUBE_CREDENTIALS/ca.crt"
umask 077
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
kubectl -n "agora-canvas-$CANVAS_ID" create token agora-deploy --duration=1h > "$tmp"
dest="$AGORA_KUBE_CREDENTIALS/$CANVAS_ID.token"
sudo install -m 0640 -g 10001 "$tmp" "$dest.new"
sudo mv "$dest.new" "$dest"
docker compose --project-name agora-backend --env-file .env \
  -f docker-compose.backend.yml -f docker-compose.kubernetes.yml up -d --no-deps --wait spring
```

- API 주소는 Spring 컨테이너에서 연결할 수 있고 서버 인증서와 일치하는 HTTPS 주소여야 합니다.
- 캔버스마다 반복하고 토큰이 만료되기 전에 갱신하세요. 서버가 요청마다 토큰 파일을 읽으므로 같은 디렉터리에서 교체하면 됩니다. `kubernetes/local/access.sh`가 같은 일을 자동으로 하므로 참고하세요. 관리자 kubeconfig를 Spring에 마운트하지 마세요. CA가 바뀌면 Spring을 다시 시작하세요.
- `kubernetes/canvas.yaml`이 예전 버전이면 다시 적용하세요. Service·Pod 권한과 같은 캔버스 안의 통신 허용이 추가되었습니다.
- NetworkPolicy를 적용하는 CNI가 필요합니다. 노드가 여러 대면 API 서버에서 다른 노드의 Pod로 가는 **GET 요청**을 CNI가 막을 수 있습니다.

## MCP

[캔버스 토큰](CANVAS_MCP.md)으로 연결한 에이전트와 봇은 canvas_kubernetes 도구를 사용합니다. 클러스터 토큰은 Spring에만 둡니다.

```json
{"id":"web","operation":"status"}
{"id":"web","operation":"apply","replicas":2,"version":""}
{"id":"web","operation":"logs","pod":"workload-…-x2k4p"}
{"id":"web-service","operation":"request","path":"/health"}
```

apply, scale, restart, delete에는 status가 돌려준 version을 전달하고, 처음 만들 때는 빈 문자열을 씁니다. 그사이 다른 사람이 설정을 바꿨으면 충돌로 거부되므로 status를 다시 읽으세요. Pod 상태만 바뀐 것은 충돌이 아닙니다.

## 시험

```bash
# 실제 클러스터(일회용)에 대한 서버 시험: 캔버스 12의 ca.crt와 12.token이 있는 폴더를 지정합니다.
AGORA_KUBE_TEST_DIR=<폴더> AGORA_KUBE_TEST_API=https://127.0.0.1:23681 ./gradlew test --tests '*KubernetesDeploymentsTest'
# 화면 조작 시험(프런트엔드): KUBE_BRIDGE가 없으면 모의 클러스터를 씁니다.
node tests/integration/kubernetes-objects.mjs
```
