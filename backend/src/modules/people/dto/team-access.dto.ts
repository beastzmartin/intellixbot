import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, ValidateNested, IsArray, ArrayMaxSize } from 'class-validator';
import { Type } from 'class-transformer';
import { TEAM_ACCESS_SECTIONS } from '../../rbac/constants/team-access.constant';

export class TeamAccessSectionDto {
  @IsString()
  @MaxLength(40)
  @IsIn(TEAM_ACCESS_SECTIONS.map((s) => s.key))
  key!: string;

  @IsOptional()
  @IsBoolean()
  team?: boolean;

  @IsOptional()
  @IsBoolean()
  leads?: boolean;
}

export class TeamAccessProjectsDto {
  @IsOptional()
  @IsIn(['ASSIGNED', 'WORKSPACE'])
  team?: 'ASSIGNED' | 'WORKSPACE';

  @IsOptional()
  @IsIn(['ASSIGNED', 'WORKSPACE'])
  leads?: 'ASSIGNED' | 'WORKSPACE';
}

export class UpdateTeamAccessDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TeamAccessSectionDto)
  sections?: TeamAccessSectionDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => TeamAccessProjectsDto)
  projects?: TeamAccessProjectsDto;
}
