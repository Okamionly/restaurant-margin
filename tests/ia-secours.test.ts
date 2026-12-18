// Claude d'abord, Groq / NVIDIA en secours (api-lib/llm.ts, 18/12/2026).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ENV = process.env;

function reponseOpenAi(texte: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content: texte }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 5 } }), { status: 200 });
}

describe('creerClaudeAvecSecours', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ENV };
    delete process.env.ANTHROPIC_API_KEY; // Claude « coupé »
    process.env.GROQ_API_KEY = 'cle-test-groq';
    delete process.env.NVIDIA_API_KEY;
  });
  afterEach(() => { process.env = ENV; vi.unstubAllGlobals(); });

  it('rejoue la demande chez Groq et rend une réponse au format Claude', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reponseOpenAi('Bonjour'));
    vi.stubGlobal('fetch', fetchMock);
    const { creerClaudeAvecSecours } = await import('../api-lib/llm');
    const r: any = await creerClaudeAvecSecours().messages.create({
      model: 'claude-sonnet-4-6', max_tokens: 100, system: 'Tu es un chef.', messages: [{ role: 'user', content: 'Salut' }],
    });
    expect(r.content[0]).toEqual({ type: 'text', text: 'Bonjour' });
    expect(r.model).toMatch(/^groq:/);
    const corps = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(corps.messages[0]).toEqual({ role: 'system', content: 'Tu es un chef.' });
    expect(corps.messages[1]).toEqual({ role: 'user', content: 'Salut' });
  });

  it('envoie les photos au modèle de vision de Groq', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reponseOpenAi('Facture lue'));
    vi.stubGlobal('fetch', fetchMock);
    const { creerClaudeAvecSecours } = await import('../api-lib/llm');
    await creerClaudeAvecSecours().messages.create({
      model: 'claude-sonnet-4-6', max_tokens: 100,
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } }, { type: 'text', text: 'Lis' }] }],
    } as any);
    const corps = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(corps.model).toMatch(/llama-4-scout/);
    expect(corps.messages[0].content[0].image_url.url).toBe('data:image/jpeg;base64,QUJD');
  });

  it("ne tente pas de secours pour un PDF : l'erreur Claude remonte", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { creerClaudeAvecSecours } = await import('../api-lib/llm');
    await expect(creerClaudeAvecSecours().messages.create({
      model: 'claude-sonnet-4-6', max_tokens: 100,
      messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'QUJD' } }] }],
    } as any)).rejects.toThrow(/ANTHROPIC_API_KEY/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('remonte l’erreur Claude si aucun secours ne répond', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    const { creerClaudeAvecSecours } = await import('../api-lib/llm');
    await expect(creerClaudeAvecSecours().messages.create({
      model: 'claude-sonnet-4-6', max_tokens: 100, messages: [{ role: 'user', content: 'Salut' }],
    })).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });

  it('llmComplete essaie Claude avant Groq', async () => {
    process.env.ANTHROPIC_API_KEY = 'cle-test-claude';
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ content: [{ type: 'text', text: 'Claude' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { llmComplete } = await import('../api-lib/llm');
    const r = await llmComplete({ system: 's', user: 'u' });
    expect(r.provider).toBe('anthropic');
    expect(String(fetchMock.mock.calls[0][0])).toContain('api.anthropic.com');
    // Sans cela, Sonnet 5.5 réfléchit sur le budget de la réponse et la coupe (19/12/2026).
    const corps = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(corps.model).toBe('claude-sonnet-5-5');
    expect(corps.thinking).toEqual({ type: 'between_tools' });
  });
});

describe('sansReflexion', () => {
  it('coupe la réflexion avec le réglage accepté par chaque modèle 5.5', async () => {
    const { sansReflexion } = await import('../api-lib/llm');
    expect(sansReflexion({ model: 'claude-sonnet-5-5' }).thinking).toEqual({ type: 'between_tools' });
    expect(sansReflexion({ model: 'claude-opus-5-5' }).thinking).toEqual({ type: 'between_tools' });
    expect(sansReflexion({ model: 'claude-haiku-5-5' }).thinking).toEqual({ type: 'disabled' });
    expect(sansReflexion({ model: 'claude-sonnet-4-6' }).thinking).toBeUndefined();
    const voulu = { type: 'adaptive' };
    expect(sansReflexion({ model: 'claude-sonnet-5-5', thinking: voulu }).thinking).toBe(voulu);
  });
});
