import { Global, Module, type OnModuleInit, Optional } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { WafMiddleware } from "./waf.middleware";

@Global()
@Module({
  providers: [WafMiddleware],
  exports: [WafMiddleware],
})
export class WafModule implements OnModuleInit {
  constructor(
    private readonly waf: WafMiddleware,
    @Optional() private readonly httpAdapterHost?: HttpAdapterHost,
  ) {}

  onModuleInit(): void {
    // Register in Fastify preHandler so JSON bodies are already parsed when
    // inspected (Nest middleware runs in middie onRequest, before body parsing).
    const instance = this.httpAdapterHost?.httpAdapter?.getInstance?.() as
      | Partial<FastifyInstance>
      | undefined;
    if (typeof instance?.addHook !== "function") return;
    instance.addHook(
      "preHandler",
      (request: FastifyRequest, reply: FastifyReply, done: () => void) => {
        if (!this.waf.inspect(request, reply)) return;
        done();
      },
    );
  }
}
