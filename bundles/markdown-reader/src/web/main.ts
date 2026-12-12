import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { connectMcpAppView } from "@ipab/mcp-apps-sdk/view";
import { Reader } from "../shared/Reader.js";
import { parsePage, record, string, type LoadPage } from "../shared/model.js";
import "./style.css";

void (async () => {
  const root = document.getElementById("reader");
  const state = document.getElementById("reader-state");
  if (!root || !state) throw new Error("Reader bootstrap is missing");
  const initialPage = parsePage(JSON.parse(state.textContent));
  const connection = await connectMcpAppView({
    appInfo: { name: "ipab-markdown-reader", version: "0.0.0" },
  });
  async function request(
    method: string,
    value: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    signal?.throwIfAborted();
    const result = await connection.callTool("reader_request", {
      method,
      value,
    });
    signal?.throwIfAborted();
    if (result.isError) throw new Error("Reader request failed");
    return record(result.structuredContent).value;
  }
  const load: LoadPage = async (target, signal) => {
    const result = record(await request("load", target, signal));
    if (result.ok === false) throw new Error(string(result.error, 1024));
    if (
      result.ok !== true ||
      !Number.isSafeInteger(result.length) ||
      Number(result.length) > 1024 * 1024
    )
      throw new Error("Invalid Reader snapshot response");
    const token = string(result.token, 64);
    try {
      let text = "";
      while (text.length < Number(result.length)) {
        signal.throwIfAborted();
        const part = string(
          await request("chunk", { token, offset: text.length }, signal),
          8000,
        );
        if (!part) throw new Error("Reader snapshot is incomplete");
        text += part;
      }
      if (text.length !== result.length)
        throw new Error("Reader snapshot length changed");
      return parsePage(JSON.parse(text));
    } finally {
      await request("release", token);
    }
  };
  const app = hydrateRoot(root, createElement(Reader, { initialPage, load }), {
    onRecoverableError: (error) => {
      console.error(error);
    },
  });
  window.addEventListener(
    "pagehide",
    () => {
      app.unmount();
      connection.close();
    },
    { once: true },
  );
})().catch((cause: unknown) => {
  console.error(cause);
  const alert = document.createElement("p");
  alert.setAttribute("role", "alert");
  alert.textContent =
    cause instanceof Error ? cause.message : "Reader startup failed";
  document.body.append(alert);
});
