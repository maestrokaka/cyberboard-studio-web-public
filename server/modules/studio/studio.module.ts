import { Module } from '@nestjs/common';
import { StudioController } from './studio.controller';
import { StudioService } from './studio.service';
import { StudioPageController } from './studio-page.controller';

@Module({ controllers: [StudioController, StudioPageController], providers: [StudioService] })
export class StudioModule {}
