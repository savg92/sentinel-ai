import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { readSecret } from '../common/secrets';
import * as fs from 'fs';

function jwtKey(kind: 'PRIVATE' | 'PUBLIC'): string {
  const file = process.env[`JWT_${kind}_KEY_FILE`];
  if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  return process.env[`JWT_${kind}_KEY`] ?? 'dev-only-key';
}

@Module({
  imports: [
    JwtModule.register({ secret: jwtKey('PRIVATE'), signOptions: { algorithm: 'RS256', expiresIn: '15m' } }),
    ThrottlerModule.forRoot([]),
  ],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {
  static privateKey = jwtKey('PRIVATE');
  static publicKey = jwtKey('PUBLIC');
  static dbUrl = readSecret('DATABASE_URL', '');
}
