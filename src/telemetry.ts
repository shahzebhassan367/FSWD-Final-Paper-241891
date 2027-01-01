import { appendFileSync } from "node:fs";
import {
  context,
  propagation,
  Span,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  ExportResultCode,
  W3CTraceContextPropagator,
} from "@opentelemetry/core";
import {
  BasicTracerProvider,
  BatchSpanProcessor,
  ReadableSpan,
} from "@opentelemetry/sdk-trace-base";
// Attributes are an allow list: never bits, cues, worlds, tables or tokens.
const allowed = ["http.method", "http.status", "dive.action", "stream.attempt"];
const file = process.env.TRACE_FILE;
const exporter = {
  export(spans: ReadableSpan[], done: (r: { code: number }) => void) {
    if (file)
      appendFileSync(
        file,
        spans
          .map((s) =>
            JSON.stringify({
              trace: s.spanContext().traceId,
              span: s.spanContext().spanId,
              parent: s.parentSpanContext?.spanId,
              name: s.name,
              service: process.env.SERVICE || "api",
              ms: s.duration[0] * 1e3 + s.duration[1] / 1e6,
              attributes: s.attributes,
            }),
          )
          .join("\n") + "\n",
      );
    done({ code: ExportResultCode.SUCCESS });
  },
  shutdown: async () => {},
};
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
propagation.setGlobalPropagator(new W3CTraceContextPropagator());
trace.setGlobalTracerProvider(
  new BasicTracerProvider({
    spanProcessors: [
      new BatchSpanProcessor(exporter, { scheduledDelayMillis: 500 }),
    ],
  }),
);
const tracer = trace.getTracer("lucid");
export async function traced<T>(
  name: string,
  attributes: Record<string, string | number>,
  fn: (s: Span) => Promise<T>,
  parent?: string,
): Promise<T> {
  const ctx = parent
    ? propagation.extract(context.active(), { traceparent: parent })
    : context.active();
  const safe = Object.fromEntries(
    Object.entries(attributes).filter(([k]) => allowed.includes(k)),
  );
  return tracer.startActiveSpan(name, { attributes: safe }, ctx, async (s) => {
    try {
      return await fn(s);
    } catch (e) {
      s.setStatus({ code: SpanStatusCode.ERROR });
      throw e;
    } finally {
      s.end();
    }
  });
}
export function traceparent() {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent ?? "";
}
