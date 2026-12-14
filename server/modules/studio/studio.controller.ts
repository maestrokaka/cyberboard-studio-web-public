import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { Request } from 'express';
import type {
  StudioHealthResponse,
  StudioTaskResponse,
  StudioWorkerResponse,
} from '@shared/api.interface';
import { StudioImagesDto, StudioStartDto, StudioTaskCredentialsDto } from './studio.dto';
import { StudioService } from './studio.service';

@Controller('api/studio')
@NeedLogin()
export class StudioController {
  constructor(private readonly studioService: StudioService) {}

  @Get('health')
  health(): Promise<StudioHealthResponse> {
    return this.studioService.health();
  }

  @Post('tasks')
  start(@Req() request: Request, @Body() body: StudioStartDto): Promise<StudioTaskResponse> {
    return this.studioService.start(request.userContext.userId, body);
  }

  @Post('tasks/status')
  status(@Req() request: Request, @Body() body: StudioTaskCredentialsDto): StudioTaskResponse {
    return this.studioService.status(request.userContext.userId, body);
  }

  @Post('tasks/cancel')
  cancel(@Req() request: Request, @Body() body: StudioTaskCredentialsDto): StudioTaskResponse {
    return this.studioService.cancel(request.userContext.userId, body);
  }

  @Post('ai/test')
  test(@Req() request: Request): Promise<StudioWorkerResponse> {
    return this.studioService.test(request.userContext.userId);
  }

  @Post('images/prepare')
  images(@Req() request: Request, @Body() body: StudioImagesDto): Promise<StudioWorkerResponse> {
    return this.studioService.images(request.userContext.userId, body);
  }
}
