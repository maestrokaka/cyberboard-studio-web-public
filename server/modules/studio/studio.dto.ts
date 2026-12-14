import { ArrayMaxSize, IsArray, IsObject, IsOptional, IsString, Matches } from 'class-validator';
import type {
  StudioImagesRequest,
  StudioJsonObject,
  StudioStartRequest,
  StudioTaskCredentials,
} from '@shared/api.interface';

export class StudioTaskCredentialsDto implements StudioTaskCredentials {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,80}$/u)
  requestId!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{24,160}$/u)
  cancelToken!: string;
}

export class StudioStartDto extends StudioTaskCredentialsDto implements StudioStartRequest {
  @IsObject()
  payload!: StudioJsonObject;
}

export class StudioImagesDto implements StudioImagesRequest {
  // Image input is checked again by the production Python image normalizer.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsObject({ each: true })
  images!: StudioJsonObject[];
}
