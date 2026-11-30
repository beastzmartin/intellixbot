import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { FoldersService } from '../services/folders.service';
import { CreateFolderDto, UpdateFolderDto, MoveFolderDto } from '../dto/folder.dto';

@ApiTags('Folders')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class FoldersController {
  constructor(private readonly foldersService: FoldersService) {}

  @Post('projects/:projectId/folders')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new Folder in a Project' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  @ApiResponse({ status: 201, description: 'Folder successfully created.' })
  async createFolder(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: CreateFolderDto,
  ) {
    return this.foldersService.createFolder(userId, projectId, dto);
  }

  @Get('projects/:projectId/folders')
  @ApiOperation({ summary: 'List all Folders in a Project' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  async listFolders(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.foldersService.listFolders(userId, projectId);
  }

  @Get('folders/:folderId')
  @ApiOperation({ summary: 'Get Folder details with subfolders and lists' })
  @ApiParam({ name: 'folderId', description: 'Folder UUID' })
  async getFolder(
    @CurrentUser('id') userId: string,
    @Param('folderId') folderId: string,
  ) {
    return this.foldersService.getFolder(userId, folderId);
  }

  @Patch('folders/:folderId')
  @ApiOperation({ summary: 'Update Folder metadata, icon, color or status' })
  @ApiParam({ name: 'folderId', description: 'Folder UUID' })
  async updateFolder(
    @CurrentUser('id') userId: string,
    @Param('folderId') folderId: string,
    @Body() dto: UpdateFolderDto,
  ) {
    return this.foldersService.updateFolder(userId, folderId, dto);
  }

  @Post('folders/:folderId/move')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move Folder to another parent folder or project with cycle detection' })
  @ApiParam({ name: 'folderId', description: 'Folder UUID' })
  async moveFolder(
    @CurrentUser('id') userId: string,
    @Param('folderId') folderId: string,
    @Body() dto: MoveFolderDto,
  ) {
    return this.foldersService.moveFolder(userId, folderId, dto);
  }

  @Delete('folders/:folderId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft delete a Folder and its child lists' })
  @ApiParam({ name: 'folderId', description: 'Folder UUID' })
  async deleteFolder(
    @CurrentUser('id') userId: string,
    @Param('folderId') folderId: string,
  ) {
    return this.foldersService.deleteFolder(userId, folderId);
  }
}
