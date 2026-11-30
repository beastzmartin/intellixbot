'use client';

import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { IdeaStage, ideasApi } from '@/lib/api/ideas.api';
import { errorText, fieldClass } from './IdeaShared';

interface Props {
  workspaceId: string;
  stages: IdeaStage[];
  onClose: () => void;
  onChanged: () => void;
}

function StageRow({ stage, onSave, disabled }: { stage: IdeaStage; onSave: (patch: Partial<IdeaStage>) => void; disabled: boolean }) {
  const [name, setName] = useState(stage.name);
  const [color, setColor] = useState(stage.color);
  const [description, setDescription] = useState(stage.description || '');
  const [limit, setLimit] = useState(stage.wipLimit ? String(stage.wipLimit) : '');
  const dirty = name !== stage.name || color !== stage.color || description !== (stage.description || '') || limit !== (stage.wipLimit ? String(stage.wipLimit) : '');
  return (
    <form className="grid flex-1 grid-cols-[auto_1fr_5rem] gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name: name.trim(), color, description: description.trim(), wipLimit: limit ? Number(limit) : null });
      }}>
      <input type="color" aria-label={`Colour of ${stage.name}`} value={color} onChange={(e) => setColor(e.target.value)} className="h-9 w-9 rounded-lg border border-border bg-input p-1" />
      <input aria-label="Column name" className={fieldClass} value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} />
      <input aria-label="Work in progress limit" className={fieldClass} type="number" min={1} max={999} placeholder="Limit" value={limit} onChange={(e) => setLimit(e.target.value)} />
      <input aria-label="Column description" className={`${fieldClass} col-span-2 col-start-1`} value={description} maxLength={300} placeholder="Description" onChange={(e) => setDescription(e.target.value)} />
      <Button type="submit" size="sm" variant="secondary" className="justify-center" disabled={!dirty || !name.trim() || disabled}>Save</Button>
    </form>
  );
}

export function StageManagerDialog({ workspaceId, stages, onClose, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const move = (index: number, by: number) => {
    const ids = stages.map((s) => s.id);
    [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
    run(() => ideasApi.reorderStages(workspaceId, ids));
  };

  return (
    <Dialog isOpen onClose={onClose} title="Board columns" description="Rename, recolour, set limits, or add your own columns." className="max-w-xl">
      <div className="space-y-3 p-5">
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {stages.map((stage, i) => (
          <div key={stage.id} className="flex items-start gap-2 border-b border-border pb-3">
            <StageRow key={`${stage.id}:${stage.name}:${stage.color}:${stage.wipLimit}:${stage.description}`} stage={stage} disabled={busy}
              onSave={(patch) => run(() => ideasApi.updateStage(workspaceId, stage.id, patch))} />
            {/* Standard columns keep their order because approval depends on it */}
            <div className="flex w-8 flex-col items-center gap-0.5">
              {stage.kind === 'CUSTOM' && (
                <>
                  <button type="button" aria-label={`Move ${stage.name} left`} disabled={busy || i === 0} onClick={() => move(i, -1)} className="p-1 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button type="button" aria-label={`Move ${stage.name} right`} disabled={busy || i === stages.length - 1} onClick={() => move(i, 1)} className="p-1 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                  <button type="button" aria-label={`Delete ${stage.name}`} disabled={busy}
                    onClick={() => window.confirm(`Delete "${stage.name}"? Its ideas move to the column before it.`) && run(() => ideasApi.deleteStage(workspaceId, stage.id))}
                    className="p-1 text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                </>
              )}
            </div>
          </div>
        ))}
        <form className="flex gap-2" onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) run(async () => { await ideasApi.createStage(workspaceId, { name: name.trim() }); setName(''); });
        }}>
          <input aria-label="New column name" className={fieldClass} placeholder="New column name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim() || busy}>Add Column</Button>
        </form>
      </div>
    </Dialog>
  );
}
