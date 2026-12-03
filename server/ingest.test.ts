import { describe, expect, test, vi } from "vitest";
import { YoutubeTranscriptDisabledError, fetchTranscript, listLanguages } from "youtube-transcript-plus";
import { startApi } from "./test/harness.ts";
import { stubAi } from "./test/stub-ai.ts";
import * as safeFetch from "./safe-fetch.ts";

vi.mock("youtube-transcript-plus", async (original) => ({
  ...(await original<typeof import("youtube-transcript-plus")>()),
  fetchTranscript: vi.fn(),
  listLanguages: vi.fn(),
}));
const transcript = vi.mocked(fetchTranscript);
const languages = vi.mocked(listLanguages);

const reply = JSON.stringify({
  title: "Cells",
  questions: [
    { type: "mcq", prompt: "What makes ATP?", choices: ["Mitochondria", "Nucleus", "Ribosome", "Wall"], answer: "Mitochondria", accepted_answers: [], explanation: "It's the powerhouse.", source_quote: "Mitochondria make ATP." },
    { type: "true_false", prompt: "Plant cells have walls.", choices: ["True", "False"], answer: "True", accepted_answers: [], explanation: "", source_quote: "" },
  ],
});

/** A one-page PDF whose only text is `text`, with a correct xref table. */
function makePdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const article = `<!doctype html><html><head><title>Cells explained</title></head><body>
  <nav>Home | Shop | Login</nav>
  <article><h1>Cells explained</h1>
    <p>Every living thing is made of cells. Mitochondria make ATP, the energy currency that powers the cell's work.</p>
    <p>Plant cells also have a rigid cell wall made of cellulose, which animal cells lack entirely.</p>
    <p>The nucleus holds DNA and controls which proteins the cell makes, and ribosomes build those proteins.</p>
  </article><footer>Copyright</footer></body></html>`;

async function setup(env: Record<string, string> = {}, contents = [reply], delayMs = 0) {
  const ai = await stubAi(contents, { pages: { "/article": article }, delayMs });
  const api = await startApi({ env: { ...ai.env, ...env } });
  const paul = await api.join("Paul");
  async function generate(fields: Record<string, string>, files: Array<{ name: string; type: string; data: Buffer | string }> = [], signal?: AbortSignal) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    for (const f of files) form.append("files", new Blob([typeof f.data === "string" ? f.data : new Uint8Array(f.data)], { type: f.type }), f.name);
    const res = await fetch(`${api.base}/api/decks/generate`, { method: "POST", headers: { "x-omzig-token": paul }, body: form, signal });
    return { status: res.status, body: await res.json() };
  }
  const sentText = (i = 0) => JSON.stringify(ai.seen[i]?.body.messages);
  return { api, ai, paul, generate, sentText };
}

describe("making a deck with AI", () => {
  test("from pasted text: a private deck of the AI's questions, with the call counted", async () => {
    const { api, ai, paul, generate, sentText } = await setup();
    const res = await generate({ text: "Mitochondria make ATP. Plant cells have walls.", count: "10", types: "mcq,true_false" });
    expect(res.status).toBe(201);

    const deck = (await api.call("GET", `/api/decks/${res.body.id}`, undefined, paul)).body;
    expect(deck.deck).toMatchObject({ title: "Cells", sourceLabel: "Pasted text", visibility: "private", mine: true });
    expect(deck.questions.map((q: { prompt: string }) => q.prompt)).toEqual(["What makes ATP?", "Plant cells have walls."]);
    expect(sentText()).toContain("Mitochondria make ATP. Plant cells have walls.");
    expect(sentText()).toContain("about 10 questions");
    expect(api.db.prepare("SELECT action, input_tokens FROM ai_calls").all()).toEqual([{ action: "generate", input_tokens: 100 }]);
    expect(ai.seen).toHaveLength(1);
  });

  test("a title typed by the user wins over the AI's", async () => {
    const { api, paul, generate } = await setup();
    const res = await generate({ text: "Some notes", title: "Bio week 3" });
    expect((await api.call("GET", `/api/decks/${res.body.id}`, undefined, paul)).body.deck.title).toBe("Bio week 3");
  });

  test("from a PDF and a text file, extracted on the server", async () => {
    const { api, paul, generate, sentText } = await setup();
    const res = await generate({}, [
      { name: "bio-ch3.pdf", type: "application/pdf", data: makePdf("Mitochondria make ATP") },
      { name: "extra.md", type: "text/markdown", data: "# Walls\nPlant cells have walls." },
    ]);
    expect(res.status).toBe(201);
    expect(sentText()).toContain("Mitochondria make ATP");
    expect(sentText()).toContain("Plant cells have walls.");
    expect((await api.call("GET", `/api/decks/${res.body.id}`, undefined, paul)).body.deck.sourceLabel).toBe("bio-ch3.pdf + 1 more");
  });

  test("from a photo, sent to the model as an image", async () => {
    const { ai, generate } = await setup();
    const res = await generate({}, [{ name: "notes.jpg", type: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) }]);
    expect(res.status).toBe(201);
    const content = (ai.seen[0]!.body.messages as Array<{ content: unknown }>)[1]!.content as Array<{ type: string; image_url?: { url: string } }>;
    expect(content.map((p) => p.type)).toEqual(["text", "image_url"]);
    expect(content[1]!.image_url!.url).toBe("data:image/jpeg;base64,/9j/4AECAw==");
  });

  test("from a web page, keeping the article and dropping the page chrome", async () => {
    const { api, paul, generate, sentText } = await setup();
    // Stub the external network boundary, not the article extraction or deck generation.
    const fetchHtml = vi.spyOn(safeFetch, "fetchPublicHtml").mockResolvedValueOnce(article);
    const res = await generate({ url: "https://example.org/article" });
    fetchHtml.mockRestore();
    expect(res.status).toBe(201);
    expect(sentText()).toContain("Mitochondria make ATP");
    expect(sentText()).not.toContain("Shop | Login");
    expect((await api.call("GET", `/api/decks/${res.body.id}`, undefined, paul)).body.deck.sourceLabel).toBe("Cells explained");
  });

  test("from a YouTube link, reading the captions in the language the video is spoken in", async () => {
    languages.mockResolvedValue([
      { languageCode: "ar", languageName: "Arabic", isAutoGenerated: false },
      { languageCode: "en", languageName: "English", isAutoGenerated: false },
      { languageCode: "en", languageName: "English", isAutoGenerated: true },
    ]);
    transcript.mockResolvedValue({
      videoDetails: { title: "But what is a neural network?" },
      segments: [
        { text: "Mitochondria make ATP,", duration: 2, offset: 0, lang: "en" },
        { text: "and it&#39;s the cell&amp;s power.", duration: 2, offset: 2, lang: "en" },
      ],
    } as never);
    const { api, paul, generate, sentText } = await setup();
    for (const link of ["https://www.youtube.com/watch?v=aircAruvnKk&t=30s", "https://youtu.be/aircAruvnKk?si=x", "https://youtube.com/shorts/aircAruvnKk", "https://m.youtube.com/embed/aircAruvnKk"]) {
      const res = await generate({ url: link });
      expect(res.status).toBe(201);
      expect(transcript).toHaveBeenLastCalledWith("aircAruvnKk", expect.objectContaining({ lang: "en", videoDetails: true }));
      expect((await api.call("GET", `/api/decks/${res.body.id}`, undefined, paul)).body.deck.sourceLabel).toBe("But what is a neural network?");
    }
    expect(sentText()).toContain("Mitochondria make ATP, and it's the cell&s power.");
  });

  test("a YouTube video without captions gets a clear refusal and no AI call", async () => {
    languages.mockRejectedValue(new YoutubeTranscriptDisabledError("aircAruvnKk"));
    const { ai, generate } = await setup();
    const res = await generate({ url: "https://www.youtube.com/watch?v=aircAruvnKk" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("video_no_captions");
    expect(res.body.error.message).toBe("Couldn't find captions for that video, so Omzig can't read it. Check the link, or paste notes about it instead.");
    expect(ai.seen).toHaveLength(0);
  });

  test("material over the size cap is refused before any AI call", async () => {
    const { ai, generate } = await setup({ AI_MAX_INPUT_CHARS: "20" });
    const res = await generate({ text: "x".repeat(21) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("material_too_long");
    expect(res.body.error.message).toContain("chapters");
    expect(ai.seen).toHaveLength(0);
  });

  test("asks for material when none is given, and rejects file types it can't read", async () => {
    const { generate } = await setup();
    expect((await generate({ text: "   " })).body.error.code).toBe("no_material");
    const odd = await generate({}, [{ name: "song.mp3", type: "audio/mpeg", data: "abc" }]);
    expect(odd.status).toBe(415);
  });

  test("with no key, AI status says so and generating refuses", async () => {
    const api = await startApi({ env: {} });
    const paul = await api.join("Paul");
    expect((await api.call("GET", "/api/ai", undefined, paul)).body).toMatchObject({ configured: false, maxInputChars: 1_000_000 });
    const form = new FormData();
    form.append("text", "notes");
    const res = await fetch(`${api.base}/api/decks/generate`, { method: "POST", headers: { "x-omzig-token": paul }, body: form });
    expect(res.status).toBe(503);
  });

  test("the daily generate cap blocks the next deck and shows in AI status", async () => {
    const { api, paul, generate } = await setup({ AI_DAILY_GENERATE: "1" });
    expect((await generate({ text: "one" })).status).toBe(201);
    const second = await generate({ text: "two" });
    expect(second.status).toBe(429);
    expect(second.body.error.message).toBe("Daily limit reached on this device, resets at midnight.");
    expect((await api.call("GET", "/api/ai", undefined, paul)).body).toMatchObject({ configured: true, generate: { ok: false, code: "ai_limit" } });
  });

  test("an AI failure leaves no deck behind", async () => {
    const { api, paul, generate } = await setup({}, ["nope", "still nope"]);
    const res = await generate({ text: "notes" });
    expect(res.status).toBe(502);
    expect((await api.call("GET", "/api/home", undefined, paul)).body.decks).toEqual([]);
  });

  test("leaving the page stops the AI call and saves no deck", async () => {
    const { api, ai, paul, generate } = await setup({}, [reply], 400);
    const leave = new AbortController();
    const pending = generate({ text: "notes" }, [], leave.signal).catch((err) => err.name);
    await new Promise((resolve) => setTimeout(resolve, 150));
    leave.abort();
    expect(await pending).toBe("AbortError");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(ai.seen).toHaveLength(1);
    expect((await api.call("GET", "/api/home", undefined, paul)).body.decks).toEqual([]);
  });
});
