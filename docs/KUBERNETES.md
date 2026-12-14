# 캔버스에서 Kubernetes 사용하기

기존 컨테이너 객체 하나가 [Deployment](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/) 하나를 관리합니다. 서버 설정 전에는 Kubernetes 작업을 사용할 수 없습니다. 기존 VM 실행과는 독립적으로 동작합니다.

## 운영자 설정

대상 클러스터와 kubectl 컨텍스트를 확인한 뒤 project-agora-BE 루트에서 실행합니다. 예시의 42를 실제 캔버스 번호로 바꾸세요. 네임스페이스는 해당 캔버스 전용으로 두세요.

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
rm -f "$tmp"
docker compose -f docker-compose.backend.yml -f docker-compose.kubernetes.yml up -d --build spring
```

- API 주소는 Spring 컨테이너에서 연결 가능하고 서버 인증서와 일치하는 HTTPS 주소로 지정합니다. 예시 CA 경로를 실제 클러스터의 공개 CA 인증서 경로로 바꾸세요. 직접 실행 시 AGORA_KUBE_DIR로 인증서와 토큰 디렉터리를 지정합니다.
- 캔버스마다 발급을 반복하고 만료 전에 토큰을 자동 갱신하세요. 서버가 매 요청마다 토큰 파일을 읽으므로 같은 디렉터리에서 원자적으로 교체하면 됩니다. 관리자 kubeconfig는 마운트하지 마세요. CA 변경 시 Spring을 재시작하세요.
- 기존 백엔드 환경 설정이 필요합니다. 브로커와 프런트엔드, MCP 서버도 변경 버전으로 배포하세요. 허용 레지스트리는 쉼표로 구분합니다. 비공개 이미지 인증은 클러스터에서 구성하세요.
- 템플릿은 Deployment 조회·생성·패치·삭제만 허용하는 서비스 계정과 [Restricted 정책](https://kubernetes.io/docs/concepts/security/pod-security-standards/), 리소스 할당량, 인바운드·아웃바운드 기본 차단 정책을 만듭니다. NetworkPolicy를 적용하는 CNI가 필요합니다. Service, Ingress, 영구 볼륨은 자동 생성하지 않습니다.

## 사용 방법

1. 컨테이너에 레지스트리 이미지 하나를 연결합니다. 예를 들어 busybox:1.37과 명령어 `sleep 3600`으로 시작할 수 있습니다. VM에서만 빌드한 이미지는 레지스트리에 먼저 올리세요. 이미지는 UID/GID 10001로 실행 가능해야 합니다.
2. 컨테이너의 Kubernetes 버튼을 열어 복제본 수를 지정하고 적용합니다. 명령과 환경 변수 변경도 다시 적용해야 반영됩니다. 일반 캔버스 설정에 비밀 값을 넣지 마세요.
3. 상태가 8초마다 갱신됩니다. WebGPU 도형은 Deployment의 집계 수치를 표시하며 개별 Pod를 식별하지 않습니다. WebGPU를 사용할 수 없으면 숫자로 확인하세요.
4. 복제본을 0으로 줄이면 중지됩니다. 최대 12개까지 늘리거나 순차 재시작할 수 있습니다. 다른 사용자가 변경한 경우 최신 상태를 조회하고 다시 시도하세요.

**객체나 캔버스를 지우기 전에 배포를 먼저 삭제하세요.** 객체 삭제 후에도 배포는 유지됩니다. 운영자는 `kubectl -n agora-canvas-42 get deployments -l agora.io/workload`로 남은 배포를 확인할 수 있습니다.

## MCP

[캔버스 토큰](CANVAS_MCP.md)으로 연결한 에이전트와 봇은 canvas_kubernetes 도구를 사용합니다. 클러스터 토큰은 Spring에만 둡니다. 변경하려면 잠금이 풀린 컨테이너에 같은 그룹으로 쓰기와 실행 권한이 있어야 합니다.

```json
{"id":"container-1","operation":"status"}
```

응답의 version 문자열을 다음 변경에 전달합니다. 최초 생성 시 빈 문자열을 사용합니다.

```json
{"id":"container-1","operation":"apply","replicas":2,"version":""}
```

apply와 scale에는 replicas가 필요합니다. restart와 delete는 id, operation, version을 받습니다. 버전 충돌 시 status를 다시 호출해 변경 내용을 확인하세요.
