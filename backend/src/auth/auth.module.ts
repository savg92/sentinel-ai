import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './jwt.guard';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import * as fs from 'fs';

function jwtKey(kind: 'PRIVATE' | 'PUBLIC'): string {
  const file = process.env[`JWT_${kind}_KEY_FILE`];
  if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  return process.env[`JWT_${kind}_KEY`] ?? 'dev-only-key';
}

@Module({
  imports: [
    DbModule,
    AuditModule,
    JwtModule.register({ privateKey: jwtKey('PRIVATE'), publicKey: jwtKey('PUBLIC'), signOptions: { algorithm: 'RS256', expiresIn: '15m' } }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard],
  // Re-export JwtModule so RealtimeModule's gateway can inject JwtService.
  exports: [AuthService, JwtAuthGuard, JwtModule],
})
export class AuthModule {}
