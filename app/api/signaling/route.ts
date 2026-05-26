import { NextResponse } from 'next/server';

// 簡易的なメモリ保存用の配列（※ローカルテスト専用です）
// Vercel本番環境では消えてしまうので、後でKVやSupabaseに置き換えます
let globalSignals: any[] = [];

export async function POST(request: Request) {
  try {
    const body = await request.json();
    console.log("シグナル受信:", body.type, "from:", body.from, "to:", body.to);
    
    // シグナルを配列に保存
    globalSignals.push({
      ...body,
      timestamp: Date.now(),
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to process signal' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
  }

  // 自分宛てのシグナルだけを取り出し、取り出したものは配列から消す（重複受信を防ぐため）
  const mySignals = globalSignals.filter(s => s.to === userId);
  globalSignals = globalSignals.filter(s => s.to !== userId);

  return NextResponse.json({ signals: mySignals });
}
