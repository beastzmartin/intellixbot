import { IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsEntityId } from '../../../common/dto/id-validators';

export class UpdateMemberRoleDto {
  @ApiProperty({ example: 'role-uuid-123', description: 'ID of the role to assign to the member' })
  @IsEntityId()
  @IsNotEmpty()
  roleId!: string;
}
