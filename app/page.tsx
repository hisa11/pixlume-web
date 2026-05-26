"use client";

import { useState } from "react";
import { useWebRTC } from "@/hooks/useWebRTC";

export default function Home() {
  const [messages, setMessages] = useState<string[]>([]);

  // 自分のIDを "browser-app"、繋ぐ相手を "desktop-app" に設定
  const { connectionState, connect, sendMessage } = useWebRTC(
    "browser-app",
    "desktop-app",
    (message) => {
      // C#からメッセージが届いたら画面に追加
      setMessages((prev) => [...prev, message]);
    }
  );

  return (
    <div className="p-8 font-sans max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold mb-6 text-blue-600">Pixlume P2P 受信テスト</h1>
      
      <div className="bg-gray-100 p-4 rounded-lg mb-6">
        <p className="mb-2">接続ステータス: <span className="font-bold">{connectionState}</span></p>
        
        {/* C#側がOfferを出した後、ブラウザ側がこのボタンを押してAnswerを返します */}
        <button 
          onClick={connect}
          className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded"
        >
          デスクトップアプリに応答する
        </button>
      </div>

      <div className="border border-gray-300 rounded-lg p-4 h-64 overflow-y-auto bg-white shadow-inner">
        <h2 className="font-bold text-gray-500 text-sm mb-2 border-b pb-1">受信ログ:</h2>
        {messages.map((msg, i) => (
          <div key={i} className="text-gray-800 py-1">{msg}</div>
        ))}
        {messages.length === 0 && (
          <p className="text-gray-400 text-sm italic">まだメッセージはありません...</p>
        )}
      </div>
    </div>
  );
}
