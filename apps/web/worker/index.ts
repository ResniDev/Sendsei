/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import {
  validateCompleteAnalysisUploadsRequest,
  validateCreateAnalysisRequest,
} from "@sendsei/contracts";
import {
  handleHostedIngestionRequest,
  type HostedIngestionBindings,
  type HostedUploadsBucket,
} from "../lib/persistence/hosted-ingestion";
import type { D1DatabaseLike } from "../lib/persistence/analysis-persistence";
import { AnalysisPersistence } from "../lib/persistence/analysis-persistence";

interface Env extends HostedIngestionBindings {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DB: D1DatabaseLike;
  UPLOADS: HostedUploadsBucket;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
  AUTHORITATIVE_CV_ENABLED?: string;
  ANALYSIS_PIPELINE_URL?: string;
  ANALYSIS_PIPELINE_TOKEN?: string;
  ANALYSIS_WORKER_CALLBACK_TOKEN?: string;
  ANALYSIS_UPLOAD_SIGNER_URL?: string;
  ANALYSIS_UPLOAD_SIGNER_TOKEN?: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    if (env.DB && env.UPLOADS) {
      const ingestionResponse = await handleHostedIngestionRequest(request, env, {
        persistence: new AnalysisPersistence(env.DB, env.UPLOADS),
        validateCreate: validateCreateAnalysisRequest,
        validateComplete: validateCompleteAnalysisUploadsRequest,
        authoritativeCv: {
          enabled: env.AUTHORITATIVE_CV_ENABLED === "true",
          dispatchUrl: env.ANALYSIS_PIPELINE_URL,
          dispatchToken: env.ANALYSIS_PIPELINE_TOKEN,
          callbackToken: env.ANALYSIS_WORKER_CALLBACK_TOKEN,
          waitUntil: (promise) => ctx.waitUntil(promise),
        },
        ...(env.ANALYSIS_UPLOAD_SIGNER_URL && env.ANALYSIS_UPLOAD_SIGNER_TOKEN ? { directUploadSigner: {
          async signPut(input) {
            const response = await fetch(env.ANALYSIS_UPLOAD_SIGNER_URL!, {
              method: "POST",
              headers: { "content-type": "application/json", authorization: `Bearer ${env.ANALYSIS_UPLOAD_SIGNER_TOKEN}` },
              body: JSON.stringify(input),
            });
            if (!response.ok) throw new Error("direct_upload_signing_failed");
            return response.json() as Promise<{ url: string; headers: Record<string, string> }>;
          },
        } } : {}),
      });
      if (ingestionResponse) return ingestionResponse;
    }

    return handler.fetch(request, env, ctx);
  },
};

export default worker;
