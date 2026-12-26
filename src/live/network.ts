import { createServer, connect, type Socket } from "node:net";
import { once } from "node:events";
import type { Agent } from "./isolation.ts";

// The isolated process has no external network interfaces. Its HTTP CONNECT
// proxy reaches this one local socket. The runner, not the agent, resolves
// endpoints. No HTTP bodies, headers or proxy requests are logged.
const allowed = {
  claude: ["api.anthropic.com", "platform.claude.com", "claude.ai"],
  codex: ["api.openai.com", "chatgpt.com", "auth.openai.com"],
};

export async function broker(path: string, agent: Agent) {
  const peers = new Set<Socket>();
  const traffic = {
    allowed: 0,
    denied: 0,
    failed: 0,
    providerDenied: 0,
    otherDenied: 0,
  };
  function track(socket: Socket) {
    peers.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => peers.delete(socket));
  }
  const proxy = createServer((client) => {
    track(client);
    client.setTimeout(15000, () => client.destroy());
    let pending = Buffer.alloc(0);
    function deny(host?: string) {
      if (
        host &&
        /(?:^|\.)(?:anthropic\.com|claude\.com|claude\.ai|openai\.com|chatgpt\.com)$/.test(
          host,
        )
      )
        traffic.providerDenied++;
      else traffic.otherDenied++;
      traffic.denied++;
      client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    }
    function route(chunk: Buffer) {
      pending = Buffer.concat([pending, chunk]);
      const end = pending.indexOf("\r\n\r\n");
      if (end < 0 && pending.length < 8192) return;
      client.off("data", route);
      const host = /^CONNECT ([a-z0-9.-]+):443 HTTP\/1\.[01]\r\n/.exec(
        pending.toString("latin1"),
      )?.[1];
      if (!host || !allowed[agent].includes(host) || end < 0 || end > 8192)
        return deny(host);
      client.pause();
      const upstream = connect({ host, port: 443 });
      track(upstream);
      upstream.once("error", () => traffic.failed++);
      upstream.once("close", () => client.destroy());
      client.once("close", () => upstream.destroy());
      upstream.once("connect", () => {
        traffic.allowed++;
        client.setTimeout(0);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(pending.subarray(end + 4));
        client.pipe(upstream).pipe(client);
      });
    }
    client.on("data", route);
  });
  proxy.maxConnections = 32;
  proxy.listen(path);
  try {
    await once(proxy, "listening");
  } catch (error) {
    proxy.close();
    throw error;
  }
  return {
    traffic,
    close() {
      proxy.close();
      for (const socket of peers) socket.destroy();
    },
  };
}

// Executed by the trusted Node runtime INSIDE the network namespace. The
// loopback bridge exists only for this adapter process and its descendants.
export const bridge = String.raw`
const net = require("node:net");
const {spawn} = require("node:child_process");
const proxy = net.createServer(client => {
  const peer = net.connect("/egress.sock");
  for (const socket of [client,peer]) {
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {client.destroy();peer.destroy();});
  }
  client.pipe(peer).pipe(client);
});
proxy.maxConnections = 32;
proxy.listen(0,"127.0.0.1",()=>{
  const url = "http://127.0.0.1:" + proxy.address().port;
  const env = {...process.env, HTTPS_PROXY:url, HTTP_PROXY:url, https_proxy:url, http_proxy:url,
    NO_PROXY:"localhost,127.0.0.1", no_proxy:"localhost,127.0.0.1", NODE_USE_ENV_PROXY:"1"};
  const adapter = spawn(process.execPath,[process.argv[1]],{stdio:"inherit",env});
  adapter.on("error",()=>process.exit(1));
  adapter.on("exit",status=>process.exit(status??1));
});
`;
