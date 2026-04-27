import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHealth() {
    return {
      status: 'ok',
      service: 'llm-api-gateway',
      timestamp: new Date().toISOString(),
    };
  }
}
