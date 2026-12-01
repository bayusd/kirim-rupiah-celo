// KirimRupiah rate proxy: Textile FX preview with CORS for the hosted UI.
// Textile's API sends no CORS headers, so browsers on GitHub Pages cannot call
// it directly. This worker performs the same read-only preview server-side.
const USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';
const IDRX = '0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (url.pathname === '/rate') {
      const sellAmount = url.searchParams.get('sellAmount') ?? '1000000';
      if (!/^\d{1,20}$/.test(sellAmount)) {
        return Response.json({ error: 'bad sellAmount' }, { status: 400, headers: cors });
      }
      const res = await fetch('https://api.textilecredit.com/v2/rfq/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chainId: 42220, sellToken: USDT, buyToken: IDRX, sellAmount }),
      });
      const json = await res.json().catch(() => ({}));
      const data = json.data ?? json;
      if (!data.buyAmount) {
        return Response.json({ error: 'no_quote', status: data.status ?? 'unknown' }, { status: 502, headers: cors });
      }
      return Response.json(
        {
          sellAmount: data.sellAmount,
          buyAmount: data.buyAmount,
          feeAmount: data.feeAmount ?? null,
          asOf: new Date().toISOString(),
          source: 'textile-preview',
        },
        { headers: { ...cors, 'Cache-Control': 'public, max-age=30' } }
      );
    }
    return Response.json(
      { service: 'kirim-rupiah-rate', endpoints: ['/rate?sellAmount=1000000'] },
      { headers: cors }
    );
  },
} satisfies ExportedHandler;
