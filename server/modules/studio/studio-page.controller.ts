import { Controller, Get, Res } from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { Response } from 'express';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { renderStudioLayout } from '../../../shared/studio-layout';

function studioIndexPath(): string {
  const file = process.env.NODE_ENV === 'production'
    ? 'dist/client/studio/index.html'
    : 'client/public/studio/index.html';
  return resolve(process.cwd(), file);
}

function setStudioPageHeaders(response: Response): void {
  response.setHeader('Permissions-Policy', 'serial=(self), microphone=(self), camera=()');
  response.setHeader('Cache-Control', 'no-cache');
}

@Controller('studio')
@NeedLogin()
export class StudioPageController {
  @Get('index.html')
  index(@Res() response: Response): void {
    setStudioPageHeaders(response);
    response.sendFile(studioIndexPath());
  }

  @Get('floating-v2.html')
  async floating(@Res() response: Response): Promise<void> {
    const html = await readFile(studioIndexPath(), 'utf8');
    setStudioPageHeaders(response);
    response.type('html').send(renderStudioLayout(html, 'floating-v2', true));
  }
}
