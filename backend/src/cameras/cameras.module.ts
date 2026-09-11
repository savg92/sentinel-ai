import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { CamerasController } from './cameras.controller';
import { CamerasService } from './cameras.service';

@Module({ imports: [DbModule, AuditModule], controllers: [CamerasController], providers: [CamerasService], exports: [CamerasService] })
export class CamerasModule {}
