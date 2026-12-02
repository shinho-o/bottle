// 상대와 카메라 영상 주고받기 (WebRTC, 폰끼리 직접 연결)
// - 영상은 서버를 거치지 않고 저장되지도 않는다. 연결에 필요한 짧은 신호만 Supabase 브로드캐스트로 주고받는다.
// - 아이들도 쓰는 앱이라 친선전(친구)과 방 코드 대결에서만 켠다. (online-screen.js에서 결정)
// - 회사/통신사 네트워크에 따라 직접 연결이 안 될 수 있다(TURN 서버 없음). 그때는 영상 없이 경기만 진행된다.
//
// 역할: id가 작은 쪽이 offer를 만든다(offerer). 상대는 연결될 때까지 'hello'를 보내고, offerer는 hello를 받으면 offer를 보낸다.
// (브로드캐스트는 저장되지 않아서, 상대가 아직 화면에 안 들어왔을 때 보낸 신호는 사라지기 때문)

const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const MAX_BITRATE = 350_000; // 영상 품질보다 데이터 절약

export class VideoLink {
  // send(msg): 상대에게 신호 보내기, onRemote(stream|null): 상대 영상, onState(text)
  constructor({ myId, peerId, send, onRemote, onState }) {
    this.offerer = myId < peerId;
    this.send = send;
    this.onRemote = onRemote;
    this.onState = onState ?? (() => {});
    this.closed = false;
    this.localStream = null;
    this.sharing = false;
    this.pendingIce = [];
    this.helloTimer = null;
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.send({ type: 'ice', candidate: candidate.toJSON() });
    };
    this.pc.ontrack = ({ streams, track }) => {
      const stream = streams[0] ?? new MediaStream([track]);
      this.onRemote(stream);
    };
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === 'connected') { this.onState('connected'); this.stopHello(); this.limitBitrate(); }
      if (s === 'failed') { this.onState('failed'); this.onRemote(null); if (this.offerer) this.offer(true); }
      if (s === 'disconnected') this.onState('reconnecting');
    };
  }

  // 내 영상을 보낼지와 함께 시작한다. share=false면 받기만 한다.
  start(localStream, share) {
    this.localStream = localStream;
    this.sharing = share && Boolean(localStream);
    if (this.offerer) {
      if (this.sharing) for (const t of localStream.getVideoTracks()) this.pc.addTrack(t, localStream);
      else this.pc.addTransceiver('video', { direction: 'recvonly' });
    } else {
      // 상대가 들어올 때까지 hello 반복
      const hello = () => this.send({ type: 'hello' });
      hello();
      this.helloTimer = setInterval(hello, 1500);
      setTimeout(() => this.stopHello(), 60_000);
    }
    this.onState('connecting');
  }

  // 카메라가 다시 켜졌을 때 보내는 영상을 바꾼다
  replaceStream(stream) {
    this.localStream = stream;
    const track = stream?.getVideoTracks()[0] ?? null;
    for (const sender of this.pc.getSenders()) {
      if (sender.track?.kind === 'video' || sender.track === null) sender.replaceTrack(track).catch(() => {});
    }
  }

  async offer(iceRestart = false) {
    if (this.closed || this.pc.signalingState !== 'stable') return;
    try {
      const desc = await this.pc.createOffer({ iceRestart });
      await this.pc.setLocalDescription(desc);
      this.send({ type: 'offer', sdp: this.pc.localDescription.toJSON() });
    } catch (err) {
      console.warn('offer 실패', err);
    }
  }

  async handle(msg) {
    if (this.closed) return;
    try {
      if (msg.type === 'hello') {
        // 아직 연결 전이면 offer를 (다시) 보낸다
        if (this.offerer && this.pc.connectionState !== 'connected') {
          if (this.pc.signalingState === 'have-local-offer') this.send({ type: 'offer', sdp: this.pc.localDescription.toJSON() });
          else await this.offer(this.pc.remoteDescription !== null);
        }
      } else if (msg.type === 'offer' && !this.offerer) {
        await this.pc.setRemoteDescription(msg.sdp);
        if (this.sharing && !this.pc.getSenders().some((s) => s.track)) {
          for (const t of this.localStream.getVideoTracks()) this.pc.addTrack(t, this.localStream);
        }
        await this.flushIce();
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        this.send({ type: 'answer', sdp: this.pc.localDescription.toJSON() });
      } else if (msg.type === 'answer' && this.offerer) {
        if (this.pc.signalingState === 'have-local-offer') {
          await this.pc.setRemoteDescription(msg.sdp);
          await this.flushIce();
        }
      } else if (msg.type === 'ice') {
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(msg.candidate);
        else this.pendingIce.push(msg.candidate);
      }
    } catch (err) {
      console.warn('영상 연결 신호 처리 실패', err);
    }
  }

  async flushIce() {
    const list = this.pendingIce;
    this.pendingIce = [];
    for (const c of list) await this.pc.addIceCandidate(c).catch(() => {});
  }

  limitBitrate() {
    for (const sender of this.pc.getSenders()) {
      if (!sender.track) continue;
      const p = sender.getParameters();
      if (!p.encodings?.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = MAX_BITRATE;
      sender.setParameters(p).catch(() => {});
    }
  }

  stopHello() {
    clearInterval(this.helloTimer);
    this.helloTimer = null;
  }

  close() {
    this.closed = true;
    this.stopHello();
    this.pc.close();
    this.onRemote(null);
  }
}
