'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Paperclip,
  Upload,
  Download,
  Trash2,
  FileText,
  Search,
  Lock,
  Globe,
  RefreshCw,
  Edit2,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import {
  projectsApi,
  ProjectAttachment,
  ProjectMilestone,
  ContentVisibility,
} from '@/lib/api/projects.api';
import {
  PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS,
  formatFileUploadError,
  readFileAsBase64WithProgress,
  validateClientFileForUpload,
} from '@/lib/files/uploadValidation';

interface ProjectFilesTabProps {
  projectId: string;
  canManageFiles: boolean;
  milestones?: ProjectMilestone[];
  onCountChanged?: (count: number) => void;
}

const FILE_CATEGORIES = ['GENERAL', 'DELIVERABLE', 'CONTRACT', 'DESIGN', 'BRIEF', 'REPORT'];

export function ProjectFilesTab({
  projectId,
  canManageFiles,
  milestones = [],
  onCountChanged,
}: ProjectFilesTabProps) {
  const [files, setFiles] = useState<ProjectAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState('');
  const [mimePrefix, setMimePrefix] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ fileName: string; percent: number } | null>(null);
  const [failedUpload, setFailedUpload] = useState<{ file: File; parentFile?: ProjectAttachment } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Upload options
  const [uploadCategory, setUploadCategory] = useState('GENERAL');
  const [uploadVisibility, setUploadVisibility] = useState<ContentVisibility>('INTERNAL_ONLY');
  const [uploadMilestoneId, setUploadMilestoneId] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');

  // Edit metadata modal
  const [editingFile, setEditingFile] = useState<ProjectAttachment | null>(null);
  const [editCategory, setEditCategory] = useState('GENERAL');
  const [editVisibility, setEditVisibility] = useState<ContentVisibility>('INTERNAL_ONLY');
  const [editDesc, setEditDesc] = useState('');
  const [editDownloadEnabled, setEditDownloadEnabled] = useState(true);

  const loadFiles = useCallback(async () => {
    try {
      setLoading(true);
      const data = await projectsApi.getFiles(projectId, {
        search: search || undefined,
        mimePrefix: mimePrefix || undefined,
      }).catch(() => []);
      setFiles(data || []);
      onCountChanged?.((data || []).length);
    } finally {
      setLoading(false);
    }
  }, [projectId, search, mimePrefix, onCountChanged]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const handleUploadFiles = async (selected: FileList | File[]) => {
    const arr = Array.from(selected);
    if (arr.length === 0) return;
    setError(null);
    setFailedUpload(null);
    setUploading(true);
    try {
      for (const file of arr) {
        const validation = validateClientFileForUpload(file, {
          allowedExtensions: PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS,
        });
        if (!validation.valid) {
          throw new Error(validation.message || 'Invalid file.');
        }
        try {
          setUploadProgress({ fileName: file.name, percent: 5 });
          const contentBase64 = await readFileAsBase64WithProgress(file, (pct) =>
            setUploadProgress({ fileName: file.name, percent: pct }),
          );
          setUploadProgress({ fileName: file.name, percent: 75 });
          await projectsApi.uploadFileWithMeta(projectId, {
            originalFileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            contentBase64,
            category: uploadCategory,
            visibility: uploadVisibility,
            milestoneId: uploadMilestoneId || null,
            description: uploadDesc.trim() || undefined,
            downloadEnabled: true,
          });
          setUploadProgress({ fileName: file.name, percent: 100 });
        } catch (uploadErr: any) {
          setFailedUpload({ file });
          throw uploadErr;
        }
      }
      setUploadDesc('');
      await loadFiles();
    } catch (err: any) {
      setError(formatFileUploadError(err, 'File upload failed.'));
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleUploadNewVersion = async (parentFile: ProjectAttachment, file: File) => {
    try {
      const validation = validateClientFileForUpload(file, {
        allowedExtensions: PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS,
      });
      if (!validation.valid) {
        setError(validation.message || 'Invalid file.');
        return;
      }
      setUploading(true);
      setError(null);
      setFailedUpload(null);
      setUploadProgress({ fileName: file.name, percent: 5 });
      const contentBase64 = await readFileAsBase64WithProgress(file, (pct) =>
        setUploadProgress({ fileName: file.name, percent: pct }),
      );
      setUploadProgress({ fileName: file.name, percent: 75 });
      await projectsApi.uploadFileVersion(projectId, parentFile.id, {
        originalFileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        contentBase64,
      });
      setUploadProgress({ fileName: file.name, percent: 100 });
      await loadFiles();
    } catch (err: any) {
      setFailedUpload({ file, parentFile });
      setError(formatFileUploadError(err, 'Failed to upload new file version.'));
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleSaveMeta = async () => {
    if (!editingFile) return;
    await projectsApi.updateFile(projectId, editingFile.id, {
      category: editCategory,
      visibility: editVisibility,
      description: editDesc.trim() || null,
      downloadEnabled: editDownloadEnabled,
    });
    setEditingFile(null);
    await loadFiles();
  };

  const filteredFiles = files.filter((f) => {
    if (categoryFilter && (f.category || 'GENERAL') !== categoryFilter) return false;
    if (visibilityFilter && (f.visibility || 'INTERNAL_ONLY') !== visibilityFilter) return false;
    return true;
  });

  const formatBytes = (b: number) => {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs text-destructive flex items-center justify-between gap-2">
          <span>{error}</span>
          {failedUpload && !uploading && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                failedUpload.parentFile
                  ? void handleUploadNewVersion(failedUpload.parentFile, failedUpload.file)
                  : void handleUploadFiles([failedUpload.file])
              }
              className="h-7 text-xs shrink-0"
            >
              Retry
            </Button>
          )}
        </div>
      )}
      {uploadProgress && (
        <div className="rounded-xl border border-border bg-card p-3 space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="truncate font-medium">Uploading {uploadProgress.fileName}</span>
            <span className="text-muted-foreground">{uploadProgress.percent}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Drag & Drop Upload Box with Classification & Client Visibility */}
      {canManageFiles && (
        <Card
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) handleUploadFiles(e.dataTransfer.files);
          }}
          className={`p-4 space-y-3 border-2 transition-colors ${dragOver ? 'border-primary bg-primary/5' : 'border-dashed border-border'
            }`}
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select
              value={uploadCategory}
              onChange={(e) => setUploadCategory(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
            >
              {FILE_CATEGORIES.map((c) => (
                <option key={c} value={c}>Category: {c}</option>
              ))}
            </select>

            <select
              value={uploadVisibility}
              onChange={(e) => setUploadVisibility(e.target.value as ContentVisibility)}
              className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
            >
              <option value="INTERNAL_ONLY">🔒 Internal Team Only</option>
              <option value="CLIENT_VISIBLE">🌐 Shared with Clients</option>
            </select>

            <select
              value={uploadMilestoneId}
              onChange={(e) => setUploadMilestoneId(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
            >
              <option value="">No milestone link</option>
              {milestones.map((m) => (
                <option key={m.id} value={m.id}>{m.title}</option>
              ))}
            </select>

            <Input
              value={uploadDesc}
              onChange={(e) => setUploadDesc(e.target.value)}
              placeholder="Optional file note..."
              className="h-8 text-xs"
            />
          </div>

          <label className="flex flex-col sm:flex-row items-center justify-center gap-2 py-3 rounded-xl bg-muted/20 hover:bg-muted/40 cursor-pointer transition-colors text-xs text-muted-foreground hover:text-foreground">
            <Upload className="w-4 h-4 text-primary" />
            <span>
              {uploading ? 'Uploading...' : 'Drag and drop files here, or click to upload to project (max 25MB)'}
            </span>
            <input
              type="file"
              multiple
              className="hidden"
              onChange={(e) => e.target.files && handleUploadFiles(e.target.files)}
            />
          </label>
        </Card>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search files by filename..."
            className="w-full h-8 rounded-lg border border-border bg-input pl-8 pr-3 text-xs"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
        >
          <option value="">All Categories</option>
          {FILE_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={visibilityFilter}
          onChange={(e) => setVisibilityFilter(e.target.value)}
          className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
        >
          <option value="">All Visibility</option>
          <option value="INTERNAL_ONLY">Internal Only</option>
          <option value="CLIENT_VISIBLE">Client Visible</option>
        </select>
        <select
          value={mimePrefix}
          onChange={(e) => setMimePrefix(e.target.value)}
          className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
        >
          <option value="">All File Types</option>
          <option value="image/">Images</option>
          <option value="application/pdf">PDFs</option>
          <option value="text/">Documents / Text</option>
        </select>
      </div>

      {/* File Table */}
      <div className="rounded-xl border border-border bg-surface overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-muted/35 border-b border-border text-muted-foreground font-medium">
            <tr>
              <th className="p-3">File Name & Description</th>
              <th className="p-3">Category / Link</th>
              <th className="p-3">Visibility</th>
              <th className="p-3">Version / Size</th>
              <th className="p-3">Uploaded By</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">Loading project files...</td>
              </tr>
            ) : filteredFiles.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-10 text-center text-muted-foreground">
                  <Paperclip className="w-6 h-6 mx-auto mb-1 opacity-40" />
                  No files match the current filter.
                </td>
              </tr>
            ) : (
              filteredFiles.map((f) => (
                <tr key={f.id} className="hover:bg-muted/20">
                  <td className="p-3">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <FileText className="w-4 h-4 text-primary shrink-0" />
                      <span>{f.originalFileName}</span>
                    </div>
                    {f.description && <p className="text-[11px] text-muted-foreground mt-0.5">{f.description}</p>}
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1">
                      <Badge variant="outline" className="text-[10px]">
                        {f.category || (f.source === 'TASK' ? `Task ${f.task?.taskKey}` : 'GENERAL')}
                      </Badge>
                      {f.milestone && (
                        <Badge variant="secondary" className="text-[10px]">{f.milestone.title}</Badge>
                      )}
                    </div>
                  </td>
                  <td className="p-3">
                    {f.visibility === 'CLIENT_VISIBLE' || f.visibility === 'SELECTED_CLIENTS' ? (
                      <Badge variant="outline" className="text-[10px] gap-1 border-amber-500/40 text-amber-600">
                        <Globe className="w-2.5 h-2.5" /> Client Shared
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-[10px] gap-1">
                        <Lock className="w-2.5 h-2.5" /> Internal
                      </Badge>
                    )}
                  </td>
                  <td className="p-3 font-mono text-muted-foreground">
                    v{f.versionNumber || 1} · {formatBytes(f.sizeBytes)}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {f.uploader?.displayName || 'User'}
                    <span className="block text-[10px]">{new Date(f.createdAt).toLocaleDateString()}</span>
                  </td>
                  <td className="p-3 text-right space-x-1 whitespace-nowrap">
                    {f.source !== 'TASK' && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => projectsApi.downloadFile(projectId, f.id, f.originalFileName)}
                          className="h-7 px-2 text-xs"
                          title="Download file"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </Button>
                        {canManageFiles && (
                          <>
                            <label
                              className="inline-flex items-center justify-center h-7 px-2 rounded-md text-xs hover:bg-muted cursor-pointer text-muted-foreground hover:text-foreground"
                              title="Upload new version"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <input
                                type="file"
                                className="hidden"
                                onChange={(e) => {
                                  const next = e.target.files?.[0];
                                  if (next) handleUploadNewVersion(f, next);
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFile(f);
                                setEditCategory(f.category || 'GENERAL');
                                setEditVisibility((f.visibility as ContentVisibility) || 'INTERNAL_ONLY');
                                setEditDesc(f.description || '');
                                setEditDownloadEnabled(f.downloadEnabled !== false);
                              }}
                              className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
                              title="Edit visibility & details"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await projectsApi.deleteFile(projectId, f.id);
                                await loadFiles();
                              }}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                              title="Remove file"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Edit File Metadata & Client Visibility Modal */}
      <Dialog open={Boolean(editingFile)} onOpenChange={(o) => !o && setEditingFile(null)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">File Visibility & Metadata</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3 text-xs">
            <p className="font-semibold text-foreground">{editingFile?.originalFileName}</p>
            <div>
              <label className="font-semibold block mb-1">Category</label>
              <select
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3"
              >
                {FILE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Client Portal Visibility</label>
              <select
                value={editVisibility}
                onChange={(e) => setEditVisibility(e.target.value as ContentVisibility)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3"
              >
                <option value="INTERNAL_ONLY">🔒 Internal Team Only</option>
                <option value="CLIENT_VISIBLE">🌐 Visible in Client Portal</option>
              </select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Description / Deliverable Note</label>
              <Input value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editDownloadEnabled}
                onChange={(e) => setEditDownloadEnabled(e.target.checked)}
              />
              <span>Allow clients to download this file</span>
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setEditingFile(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleSaveMeta}>Save File Settings</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
