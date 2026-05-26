import { useEffect, useRef, useCallback, useState } from "react";

interface SignalData {
  type: "offer" | "answer" | "ice-candidate";
  data: any;
  from: string;
  to: string;
}

interface FileTransferMetadata {
  type: "file-start" | "file-data" | "file-end";
  fileName?: string;
  fileSize?: number;
  chunkIndex?: number;
  totalChunks?: number;
  checksum?: string;
}

interface FileTransferState {
  fileName: string;
  fileSize: number;
  receivedBytes: number;
  chunks: ArrayBuffer[];
  startTime: number;
  lastProgress: number;
}

export function useWebRTC(
  myId: string,
  peerId: string,
  onMessage: (message: string) => void,
  onFileReceived?: (fileName: string, blob: Blob, speed: number) => void,
) {
  const [connectionState, setConnectionState] = useState<
    "disconnected" | "connecting" | "connected"
  >("disconnected");
  const [transferProgress, setTransferProgress] = useState(0);

  const peerConnection = useRef<RTCPeerConnection | null>(null);
  const dataChannel = useRef<RTCDataChannel | null>(null);
  const pollingInterval = useRef<NodeJS.Timeout | null>(null);
  const pendingCandidates = useRef<RTCIceCandidateInit[]>([]);
  const onMessageRef = useRef(onMessage);
  const onFileReceivedRef = useRef(onFileReceived);
  const fileTransferRef = useRef<FileTransferState | null>(null);

  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);

  useEffect(() => {
    onFileReceivedRef.current = onFileReceived;
  }, [onFileReceived]);

  const sendSignal = useCallback(
    async (type: string, data: any) => {
      try {
        await fetch("/api/signaling", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type, data, from: myId, to: peerId }),
        });
      } catch (error) {
        console.error("シグナル送信エラー:", error);
      }
    },
    [myId, peerId],
  );

  const connect = useCallback(async () => {
    if (peerConnection.current) return;
    setConnectionState("connecting");

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    peerConnection.current = pc;

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") setConnectionState("connected");
      if (pc.connectionState === "failed") setConnectionState("disconnected");
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal("ice-candidate", event.candidate);
      }
    };

    pc.ondatachannel = (event) => {
      dataChannel.current = event.channel;
      event.channel.binaryType = "arraybuffer";
      event.channel.bufferedAmountLowThreshold = 256 * 1024; // 256KBをしきい値に設定

      event.channel.onmessage = (e) => {
        if (typeof e.data === "string") {
          // テキストメッセージまたはメタデータ
          const message = e.data;

          // メタデータ判定（JSONで始まる場合）
          if (message.startsWith("{")) {
            try {
              const metadata: FileTransferMetadata = JSON.parse(message);

              if (metadata.type === "file-start") {
                console.log(
                  `📥 ファイル受信開始: ${metadata.fileName} (${metadata.fileSize} bytes)`,
                );
                fileTransferRef.current = {
                  fileName: metadata.fileName!,
                  fileSize: metadata.fileSize!,
                  receivedBytes: 0,
                  chunks: [],
                  startTime: Date.now(),
                  lastProgress: 0,
                };
                setTransferProgress(0);
              } else if (metadata.type === "file-end") {
                if (fileTransferRef.current) {
                  const elapsed =
                    (Date.now() - fileTransferRef.current.startTime) / 1000;
                  const speed =
                    fileTransferRef.current.fileSize / (1024 * 1024 * elapsed);
                  console.log(
                    `✅ ファイル受信完了: ${fileTransferRef.current.fileName} ` +
                      `(${(fileTransferRef.current.fileSize / 1024 / 1024).toFixed(2)}MB in ${elapsed.toFixed(2)}s, ${speed.toFixed(2)}MB/s)`,
                  );

                  // ファイル完成
                  const blob = new Blob(fileTransferRef.current.chunks, {
                    type: "application/octet-stream",
                  });
                  onFileReceivedRef.current?.(
                    fileTransferRef.current.fileName,
                    blob,
                    speed,
                  );
                  fileTransferRef.current = null;
                }
              }
            } catch {
              // JSONパースに失敗したら通常のテキストメッセージとして扱う
              onMessageRef.current(message);
            }
          } else {
            // 通常のテキストメッセージ
            onMessageRef.current(message);
          }
        } else if (e.data instanceof ArrayBuffer) {
          // バイナリデータ（ファイルチャンク）
          if (fileTransferRef.current) {
            fileTransferRef.current.chunks.push(e.data);
            fileTransferRef.current.receivedBytes += e.data.byteLength;

            // 進捗を10%刻みで更新 (React状態の遅れによるログ重複を防ぐためlastProgressで管理)
            const progress = Math.floor(
              (fileTransferRef.current.receivedBytes /
                fileTransferRef.current.fileSize) *
                100,
            );
            if (
              Math.floor(progress / 10) >
                Math.floor(fileTransferRef.current.lastProgress / 10) ||
              progress === 100
            ) {
              // 100%の重複出力を防ぐ
              if (fileTransferRef.current.lastProgress !== progress) {
                fileTransferRef.current.lastProgress = progress;
                setTransferProgress(progress);
                const logMsg = `📦 受信中... ${(fileTransferRef.current.receivedBytes / 1024 / 1024).toFixed(2)} / ${(fileTransferRef.current.fileSize / 1024 / 1024).toFixed(2)} MB (${progress}%)`;
                console.log(logMsg);
                onMessageRef.current(logMsg); // ログUIにも表示
              }
            }
          }
        }
      };

      event.channel.onbufferedamountlow = () => {
        // 送信側のバッファ通知（フロー制御）
        if (event.channel.readyState === "open") {
          event.channel.send(JSON.stringify({ type: "buffer-ready" }));
        }
      };
    };

    // ポーリング処理（VercelからC#のOffer/ICEを受け取る）
    const pollSignals = async () => {
      if (pc.connectionState === "connected") return;

      try {
        const res = await fetch(`/api/signaling?userId=${myId}`);
        const data = await res.json();

        for (const signal of data.signals || []) {
          if (signal.from !== peerId) continue;

          if (signal.type === "offer") {
            await pc.setRemoteDescription(
              new RTCSessionDescription(signal.data),
            );
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendSignal("answer", answer);

            // 保留していたICEを追加
            for (const candidate of pendingCandidates.current) {
              await pc
                .addIceCandidate(new RTCIceCandidate(candidate))
                .catch(console.error);
            }
            pendingCandidates.current = [];
          } else if (signal.type === "ice-candidate") {
            if (!pc.remoteDescription) {
              pendingCandidates.current.push(signal.data);
            } else {
              await pc
                .addIceCandidate(new RTCIceCandidate(signal.data))
                .catch(console.error);
            }
          }
        }
      } catch (e) {
        // 無視
      }
    };

    pollingInterval.current = setInterval(pollSignals, 1000);
  }, [myId, peerId, sendSignal]);

  useEffect(() => {
    return () => {
      if (pollingInterval.current) clearInterval(pollingInterval.current);
      if (peerConnection.current) peerConnection.current.close();
    };
  }, []);

  const sendMessage = useCallback((text: string) => {
    if (dataChannel.current?.readyState === "open") {
      dataChannel.current.send(text);
    }
  }, []);

  const sendFile = useCallback((file: File) => {
    if (dataChannel.current?.readyState !== "open") {
      console.error("データチャンネルが開いていません");
      return;
    }

    const chunkSize = 256 * 1024; // 256KB（高速転送向け）
    const reader = new FileReader();
    let chunkIndex = 0;
    const totalChunks = Math.ceil(file.size / chunkSize);

    // ファイル開始シグナル
    dataChannel.current.send(
      JSON.stringify({
        type: "file-start",
        fileName: file.name,
        fileSize: file.size,
        totalChunks,
      } as FileTransferMetadata),
    );

    reader.onload = (event) => {
      const chunk = event.target?.result as ArrayBuffer;
      dataChannel.current?.send(chunk);
      chunkIndex++;

      // すべてのチャンクを送信完了したら終了シグナル送信
      if (chunkIndex * chunkSize >= file.size) {
        dataChannel.current?.send(
          JSON.stringify({
            type: "file-end",
            fileName: file.name,
          } as FileTransferMetadata),
        );
        console.log(`✅ ファイル送信完了: ${file.name}`);
      } else {
        // 次のチャンクを読み込み
        const start = chunkIndex * chunkSize;
        const end = Math.min(start + chunkSize, file.size);
        reader.readAsArrayBuffer(file.slice(start, end));
      }
    };

    // 最初のチャンクを読み込み開始
    reader.readAsArrayBuffer(file.slice(0, chunkSize));
  }, []);

  return { connectionState, transferProgress, connect, sendMessage, sendFile };
}
