import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { REFRESH_TOKEN_COOKIE_NAME } from './modules/auth/auth.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Pocketly API')
    .setDescription(
      'Student Digital Micro-Banking & Financial Management RESTful API',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'HS256 JWT Access Token (15m TTL)',
      },
      'JWT-auth',
    )
    .addCookieAuth(REFRESH_TOKEN_COOKIE_NAME, {
      type: 'apiKey',
      in: 'cookie',
      name: REFRESH_TOKEN_COOKIE_NAME,
      description: 'HTTP-only 7-day JWT Refresh Token cookie',
    })
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const configService = app.get(ConfigService);
  const port = configService.get<number>('app.port', 3000);
  await app.listen(port);

  const logger = new Logger('Bootstrap');
  logger.log(`Pocketly API running on http://localhost:${port}/api`);
  logger.log(`Swagger UI available at http://localhost:${port}/api/docs`);
}

bootstrap();
