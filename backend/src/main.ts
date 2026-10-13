import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

process.on('unhandledRejection', (reason) => {
  // Last-resort backstop: a poison job or callback must degrade, never kill
  // the security monitor. Every async boundary also catches locally.
  // eslint-disable-next-line no-console
  console.error(`[unhandledRejection] ${(reason as Error)?.message ?? reason}`);
});

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({ origin: (process.env.CORS_ORIGINS ?? 'https://sentinel.local').split(','), credentials: true });
  await app.listen(3000);
}
bootstrap();
