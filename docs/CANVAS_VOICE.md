# 캔버스 음성 통화

채팅·통화는 하나의 패널 안에서 **채팅 / 통화** 탭으로 전환합니다. 상단 **음성 통화** 버튼도 이 패널의 통화 탭을 엽니다. **통화 참여**를 누르면 브라우저의 마이크 권한 요청 후 통화에 참여합니다. 마이크 끄기는 송신 트랙만, 소리 끄기는 이 기기의 수신 오디오만 음소거합니다.

채팅 탭으로 전환하거나 패널을 접어도 통화와 음소거 설정은 유지됩니다. 접힌 패널 버튼과 상단 마이크에 통화 중 표시가 남습니다. 채팅 멘션은 같은 패널의 채팅 탭을 열어 해당 메시지로 이동합니다. 나가기·캔버스 이동·연결 종료 시 마이크 트랙과 서버 미디어 연결을 정리합니다. 짧은 RTC/캔버스 소켓 재연결과 동일 계정의 프로필 새로고침은 통화 참여 상태와 기존 마이크, 음소거, 상대방 볼륨을 유지합니다. 복구 중에는 송수신을 멈추고, 인증된 RTC 멤버십을 다시 받으면 브로커가 새 미디어 세션 offer를 보내 자동 복귀합니다. 신호 연결을 60초 안에 복구하지 못하면 마이크를 해제하고 종료합니다. 권한 회수·정책상 연결 종료(1008)·계정 변경·명시적 나가기에는 자동 복귀하지 않습니다.

## 서버 기반 전달(SFU)

통화 미디어는 참가자 사이에 직접 연결하지 않고 Wall Phoenix 브로커에 내장된 SFU(Selective Forwarding Unit, [Elixir WebRTC](https://github.com/elixir-webrtc/ex_webrtc))를 거쳐 전달합니다.

```text
브라우저 A ─ TURN/TLS 443 ─ coturn ─┐                 ┌─ coturn ─ TURN/TLS 443 ─ 브라우저 B
                                     └─ 브로커 SFU ─────┘
           (PeerConnection 1개)      10.42.0.3        (PeerConnection 1개)
```

- 참가자마다 **서버와의 PeerConnection 1개**만 유지합니다. 연결 수는 O(P²)가 아니라 O(P)이며 TURN 할당도 참가자당 1개입니다.
- **서버가 항상 offer를 보냅니다.** 첫 offer에는 이 참가자의 송신 슬롯 3개(`voice`, `screen`, `screen_audio`)와 같은 채널의 다른 참가자별 수신 슬롯 3개가 들어 있습니다. 브라우저는 송신 슬롯을 `sendonly`로 바꿔 answer만 보내므로 offer 충돌(glare)이 없습니다.
- 화면 공유 시작·종료와 화면 소리 전환은 예약된 송신 슬롯에서 `replaceTrack`만 하므로 재협상이 필요 없습니다. 참가자가 입장·퇴장하면 서버가 다른 참가자에게 재협상 offer를 보냅니다.
- offer의 `tracks`(mid → `{peer_id, kind}`)가 각 수신 트랙의 주인을 알려 줍니다. 스트림 ID에 의존하지 않습니다.
- 서버는 RTP를 디코딩·녹음·저장하지 않고 SSRC/페이로드 타입만 바꿔 전달합니다. 다만 DTLS-SRTP는 브라우저와 서버 사이에서 종료되므로, 종단 간이 아니라 **구간별(브라우저↔서버) 암호화**입니다.
- 새 수신자가 화면을 받기 시작하거나 수신자가 PLI를 보내면 서버가 송신자에게 키프레임을 요청합니다(트랙당 500ms 제한). 모든 수신자가 같은 스트림을 디코딩할 수 있도록 오디오는 Opus, 영상은 VP8로 고정합니다.
- 상대방별 음량·전체 소리 끄기는 수신 측 Web Audio에서만 적용되며 서버는 관여하지 않습니다.

`voice_state`는 인증된 같은 캔버스의 RTC 멤버에게 참여·음소거·화면 공유 상태를 알립니다. 브로커는 같은 `voice_state`로 SFU 방 입장·퇴장·채널 이동을 처리하고, 채널 접근 권한 확인(`voice_channel_access`)을 통과한 멤버만 해당 채널의 SFU 방에 넣습니다. 권한이 회수되면 SFU 방에서도 즉시 제거합니다. 통화방 입장(`voice_join`), 퇴장(`voice_leave`), 화면 공유 시작·중지 전환은 현재 `voice_active` 상태인 같은 채널 참여자에게만 `voice_notice`로 전송되어 효과음을 재생합니다. peer ID는 서버가 결정합니다. 늦게 입장한 클라이언트는 `rtc_peers`의 `voice_active`·`voice_muted`·`screen_sharing`으로 현재 상태를 받습니다.

신호는 `sfu_signal`만 사용합니다. 서버 → 브라우저: `offer`(`session`, `description`, `publish`, `tracks`), `candidate`. 브라우저 → 서버: `answer`, `candidate`, `restart`(`rebuild`). 모든 메시지에 서버가 발급한 `session`이 붙고, 다른 세션이나 다른 소켓의 신호는 무시됩니다. 이전 P2P용 `rtc_signal`은 거부되므로 변경 전 탭은 새로고침해야 합니다.

## 연결 복구

브라우저의 서버 연결이 `disconnected`/`failed`가 되면 브라우저가 `restart`를 요청하고 서버가 ICE 재시작 offer를 보냅니다. 세 번째 시도부터는 `rebuild: true`로 새 세션(새 PeerConnection)을 요청하며, 4회 실패하면 수동 재시도 버튼을 표시합니다. 서버도 answer를 15초 안에 받지 못하거나 연결이 `failed`가 되면 세션을 새로 만듭니다. TURN 자격 증명이 갱신되면 브라우저 설정을 바꾼 뒤 서버에 ICE 재시작을 요청합니다. WebSocket 송신 예산이 가득 찼을 때의 신호는 짧게 큐에 보관해 재전송하며, 교체된 세션의 신호는 버립니다.

## 미디어 경로와 격리

미디어는 Wall이 RTC 소켓으로 발급한 TURN/TLS 자격 증명과 `iceTransportPolicy: relay`로 전송합니다. coturn의 피어 허용 주소는 SFU(`10.42.0.3`) 하나뿐이므로 브라우저끼리의 중계는 불가능합니다. SFU는 격리된 미디어 네트워크 주소에서만 ICE 후보를 만들고(`SFU_ICE_IP`), UDP 포트는 `SFU_ICE_PORTS`(기본 50200–50999) 범위를 사용합니다. 자세한 구성은 Wall의 `media/README.md`를 참고하세요.

HTTPS와 브라우저 마이크 권한이 필요합니다.

## 출력과 음량

각 상대방 아래의 볼륨 슬라이더(0–100%)는 내 기기에서만 적용됩니다. Web Audio GainNode로 음량을 제어하고, 사용할 수 없는 환경에서는 오디오 요소의 볼륨으로 대체합니다. 전체 소리 끄기/켜기는 상대방별 설정을 바꾸지 않습니다. 같은 상대방이 새 RTC ID로 재접속해도 캔버스에 머무는 동안 설정을 유지합니다.

수신 스트림을 Web Audio에만 연결하면 브라우저에 따라 RTP는 수신하면서 실제 샘플 디코딩/재생은 시작하지 않을 수 있습니다. 수신 `audio` 요소에도 스트림을 설정해 `play()`를 호출하고, Web Audio로 출력하는 동안 이 요소는 항상 `muted=true`, `volume=0`으로 유지합니다. 실제 소리는 GainNode 경로에서만 출력해 중복 재생을 막습니다. 관련 비교 구현은 [LiveKit RemoteAudioTrack](https://github.com/livekit/client-sdk-js/blob/main/src/room/track/RemoteAudioTrack.ts)을 참고하세요.

시스템 오디오는 마이크와 별도의 오디오 슬롯으로 전송합니다. 통화 패널의 상대방 음량은 음성에만 적용하고, 공유 화면 창의 시스템 오디오 볼륨은 해당 사용자의 공유 소리에만 적용합니다. 수신자는 두 설정을 독립적으로 조절할 수 있으며 전체 소리 끄기는 양쪽을 모두 음소거합니다. 송신자의 공유 소리 음량 설정은 별도로 유지됩니다. 음성 감지 표시는 샘플 배열을 재사용하고 실제 상태가 바뀔 때만 DOM 클래스를 변경합니다.

## 검증

- `node --test tests/voiceCall.test.js`: 서버 offer 처리, 송신 슬롯 할당, mid 기반 수신 트랙 배치, 세션 교체·오래된 신호 무시, 화면 공유의 무재협상 트랙 교체, ICE 재시작 → 세션 재생성 → 실패 표시, 재연결 중 미디어 중단과 설정 유지, 채널 이동, TURN 갱신, 송신 백프레셔를 검증합니다.
- Wall `broker/test/sfu_test.exs`: 두 개의 Elixir WebRTC 클라이언트가 SFU를 거쳐 실제 RTP를 주고받고, 수신자의 PLI가 화면 송신자에게 전달되며, 퇴장 시 트랙이 제거되고, 다른 세션·소켓의 신호가 무시되는지 확인합니다. `room_test.exs`는 채널별 SFU 입장과 `rtc_signal` 거부를 검증합니다.
- `tests/integration/voice-sfu.mjs`: 배포된 스택에서 실제 Chrome 세 개가 TURN/TLS 443 → coturn → SFU 경로로 통화합니다. 440Hz 톤 마이크의 수신 RMS로 실제 소리를, 선택된 후보 쌍으로 relay 전용·SFU 주소를 확인하고, 음소거, 상대방 음량, 화면 공유 디코딩, 중도 입장자의 음성·화면 수신, 퇴장, ICE 재시작을 검증합니다. 계정 없이 실행할 수 있도록 Wall의 테스트 전용 브리지(`broker/scripts/sfu_e2e_bridge.exs`)를 실행 중인 브로커에 한 번 띄우고 접속 한 번 뒤 종료합니다.

  ```sh
  docker exec agora-broker /app/bin/agora_broker rpc "$(cat ../project-agora-Wall/broker/scripts/sfu_e2e_bridge.exs)"
  SFU_BRIDGE_HOST=<agora-services의 브로커 IP> node tests/integration/voice-sfu.mjs
  ```

  실행 환경은 `agora-services` 네트워크에 연결되어야 하고, `frelog.p-e.kr`이 호스트 443(TURN 진입점)으로 해석되어야 합니다.
- `chat-comments-scroll.mjs`는 캔버스의 실제 통화 참여·음소거·나가기 UI를 확인합니다.
