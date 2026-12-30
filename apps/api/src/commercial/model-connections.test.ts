import { afterEach, expect, it, vi } from "vitest";
import { action, catalog, inferText, ModelConnections } from "./model-connections.js";
import { ChatGPTLogin, verifyAccount } from "./chatgpt-login.js";
import { randomUUID, generateKeyPairSync, sign } from "node:crypto";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("rejects arbitrary hosts, provider spoofing and unsupported downloads", () => {
  expect(
    action.safeParse({ action: "connect", source: "chatgpt", credential: "invalid" })
      .success,
  ).toBe(false);
  expect(
    action.safeParse({
      action: "connect",
      source: "openai",
      url: "http://localhost",
      credential: "invalid",
    }).success,
  ).toBe(false);
  expect(action.safeParse({ action: "download", model: "../foo" }).success).toBe(false);
  expect(
    action.safeParse({
      action: "choose",
      model: "test",
      target: "engineering",
      source: "local",
      ownerId: "other",
    }).success,
  ).toBe(false);
});
it("requires the selected account, session, model and an active connection", async () => {
  const fake = randomUUID();
  const request = vi.fn((url: string, options: RequestInit) => {
    expect(options.redirect).toBe("error");
    if (url.endsWith("/models"))
      return Promise.resolve(Response.json({ data: [{ id: "gpt-specialist" }, { id: "gpt-image-1" }] }));
    return Promise.resolve(Response.json({
      output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
    }));
  });
  vi.stubGlobal("fetch", request);
  let active = true;
  const connections = new ModelConnections(
    false,
    (session, owner) => Promise.resolve(active && session === "session" && owner === "one"),
  );
  await connections.connect("one:alpha", "session", "openai", fake);
  const ws = connections.workspace("one:alpha");
  expect(JSON.stringify([...ws.links])).not.toContain(fake);
  expect(ws.links.get("openai")?.models).toEqual(["gpt-specialist"]);
  ws.specialist = { source: "openai", model: "gpt-specialist" };
  await expect(
    connections.generate("one:alpha", "Respond", "Hello", "session"),
  ).resolves.toMatchObject({ outputText: "ok" });
  for (const scope of ["two:alpha", "one:beta"]) {
    connections.workspace(scope).specialist = ws.specialist;
    await expect(connections.generate(scope, "Respond", "Hello", "session")).rejects.toThrow();
  }
  active = false;
  await expect(connections.generate("one:alpha", "Respond", "Hello", "session")).rejects.toThrow();
  ws.links.clear();
  await expect(connections.generate("one:alpha", "Respond", "Hello", "session")).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});
it("accepts only listed ChatGPT models and completed streams", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          models: [
            { visibility: "list", slug: "example" },
            { visibility: "hide", slug: "private" },
          ],
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          'data: {"type":"response.output_text.delta","delta":"hello"}\n\ndata: {"type":"response.completed"}\n\n',
        ),
      )
      .mockResolvedValueOnce(
        new Response('data: {"type":"response.output_text.delta","delta":"partial"}\n'),
      ),
  );
  expect(await catalog("chatgpt", randomUUID())).toEqual(["example"]);
  expect(await inferText("chatgpt", randomUUID(), "example", "Answer", "Hello")).toBe(
    "hello",
  );
  await expect(
    inferText("chatgpt", randomUUID(), "example", "Answer", "Hello"),
  ).rejects.toThrow();
});
it("uses loopback PKCE and denies invalid state and declined authorization without exchange", async () => {
  const login = new ChatGPTLogin("urn:uuid:" + randomUUID());
  const accept = vi.fn();
  const url = new URL(await login.begin("one:alpha", accept));
  const callback = new URL(url.searchParams.get("redirect_uri")!);
  expect(callback.hostname).toBe("127.0.0.1");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.has("code_verifier")).toBe(false);
  callback.searchParams.set("state", "invalid");
  expect((await fetch(callback)).status).toBe(400);
  callback.searchParams.set("state", url.searchParams.get("state")!);
  callback.searchParams.set("error", "access_denied");
  expect((await fetch(callback)).status).toBe(400);
  expect(accept).not.toHaveBeenCalled();
});
it("uses the official Claude and Gemini APIs with separate response formats", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ content: [{ type: "text", text: "Claude response" }] }),
    )
    .mockResolvedValueOnce(
      Response.json({
        candidates: [{ content: { parts: [{ text: "Gemini response" }] } }],
      }),
    );
  vi.stubGlobal("fetch", request);
  expect(
    await inferText("anthropic", randomUUID(), "claude-opus", "Answer", "Hello"),
  ).toBe("Claude response");
  expect(
    await inferText("gemini", randomUUID(), "gemini-flash", "Answer", "Hello"),
  ).toBe("Gemini response");
  expect(request.mock.calls[0]?.[0]).toBe("https://api.anthropic.com/v1/messages");
  expect(request.mock.calls[1]?.[0]).toBe(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-flash:generateContent",
  );
});

it("accepts a single audience array and rejects a different client or nonce",async()=>{
  const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const kid=randomUUID();
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({keys:[{...publicKey.export({format:"jwk"}),kid}]})));
  const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims={iss:"https://auth.openai.com",aud:["athena-test"],nonce:"fresh",sub:"example",exp:Date.now()/1000+60};
  const content=encode({kid,alg:"RS256"})+"."+encode(claims);
  const jwt=content+"."+sign("RSA-SHA256",Buffer.from(content),privateKey).toString("base64url");
  await expect(verifyAccount(jwt,"athena-test","fresh")).resolves.toBe("example");
  await expect(verifyAccount(jwt,"other","fresh")).rejects.toThrow();
  await expect(verifyAccount(jwt,"athena-test","wrong")).rejects.toThrow();
});

it("keeps project sharing separate from specialist selection and invalidates replaced links",async()=>{
  const request=vi.fn().mockResolvedValueOnce(Response.json({models:[{slug:"example",visibility:"list"}]}))
    .mockResolvedValueOnce(new Response('data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.completed"}\n\n'))
    .mockResolvedValueOnce(Response.json({models:[{slug:"example",visibility:"list"}]}));
  vi.stubGlobal("fetch",request);
  const models=new ModelConnections(true,()=>Promise.resolve(true));
  await models.connect("one:project","session","chatgpt",randomUUID());
  const connectionId=models.workspace("one:project").links.get("chatgpt")!.id;
  const sharing={source:"chatgpt",model:"example",connectionId,consent:"engineering-project-v1"} as const;
  const run=(scope:string)=>models.generate(scope,"Review","Example code",undefined,{sharing,signal:new AbortController().signal});
  await expect(models.projectConnection("one:project",sharing,"different")).rejects.toThrow();
  await expect(run("two:project")).rejects.toThrow();
  await expect(run("one:project")).resolves.toMatchObject({outputText:"ok"});
  expect(models.workspace("one:project").specialist).toBeUndefined();
  await models.connect("one:project","session","chatgpt",randomUUID());
  await expect(run("one:project")).rejects.toThrow();
  models.workspace("one:project").links.delete("chatgpt");
  await expect(run("one:project")).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(3);
});

it("shares only live ChatGPT status across sessions of one owner and company", async () => {
  const valid = vi.fn((session: string, owner: string) =>
    Promise.resolve(session === "web" && owner === "owner"));
  const models = new ModelConnections(false, valid);
  const scope = "owner:workspace";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
    Response.json({ models: [{ visibility: "list", slug: "example" }] }),
  ));
  await models.connect(scope, "web", "chatgpt", randomUUID());
  const workspace = models.workspace(scope);
  workspace.specialist = { source: "chatgpt", model: "example" };
  const link = workspace.links.get("chatgpt")!;
  const mobile = await models.sessionView(scope, "mobile");
  expect(mobile).toEqual({
    chatgptConnectedElsewhere: true, connections: [], specialist: null, engineering: null,
  });
  const web = await models.sessionView(scope, "web");
  expect(web.chatgptConnectedElsewhere).toBe(false);
  expect(web.connections).toMatchObject([{source: "chatgpt", models: ["example"]}]);
  await expect(models.generate(scope, "Reply", "Example", "mobile")).rejects.toThrow();
  for (const other of ["owner:other", "other:workspace"]) {
    expect((await models.sessionView(other, "mobile")).chatgptConnectedElsewhere).toBe(false);
  }
  valid.mockResolvedValueOnce(false);
  expect((await models.sessionView(scope, "mobile")).chatgptConnectedElsewhere).toBe(false);
  link.expires = Date.now() - 1;
  expect((await models.sessionView(scope, "mobile")).chatgptConnectedElsewhere).toBe(false);
  link.expires = Date.now() + 30000;
  const reading = models.sessionView(scope, "mobile");
  workspace.links.delete("chatgpt");
  expect((await reading).chatgptConnectedElsewhere).toBe(false);
  expect((await models.sessionView(scope, "mobile")).chatgptConnectedElsewhere).toBe(false);
});
