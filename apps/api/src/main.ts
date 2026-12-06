import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: true });
  // Passport photos arrive as raw bytes (not JSON/multipart); the type is verified from the file's magic bytes in the service.
  app.useBodyParser("raw", { type: ["image/jpeg", "image/png", "image/webp", "application/pdf"], limit: "10mb" });
  // Customer site (3100), back-office proxy is server-side (no CORS), Conductor PWA dev (5273) and preview build (4273).
  const origins = (process.env.CORS_ORIGINS ?? "http://localhost:3100,http://localhost:5273,http://localhost:4273").split(",").map((s) => s.trim());
  app.enableCors({ origin: origins, credentials: true, exposedHeaders: ["Content-Disposition"] });
  app.enableShutdownHooks();
  const port = Number(process.env.API_PORT ?? 4100);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Babadok Express API listening on http://localhost:${port}`);
}
void bootstrap();
