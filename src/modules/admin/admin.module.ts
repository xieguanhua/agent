import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/keys.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [KeysModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
