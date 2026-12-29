'use client';

import type { TeamReelScript } from '../../types/ai-team';
import { CopyButton } from '../growth/growth-ui';
import { reelScriptText } from '../../lib/ai-team.client';
import { TextField } from './team-ui';

/** The script for a person who films it, scene by scene. */
export function ReelForm({
  reel,
  disabled,
  onChange,
}: {
  reel: TeamReelScript;
  /** The script can still be read and copied. */
  disabled: boolean;
  onChange: (reel: TeamReelScript) => void;
}) {
  const changeScene = (index: number, changes: Partial<TeamReelScript['scenes'][number]>) =>
    onChange({
      ...reel,
      scenes: reel.scenes.map((scene, place) =>
        place === index ? { ...scene, ...changes } : scene
      ),
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Reel script</h3>
        <CopyButton label="Copy the script" text={reelScriptText(reel)} />
      </div>
      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        <TextField
          label="First words (hook)"
          value={reel.hook}
          rows={2}
          onChange={(hook) => onChange({ ...reel, hook })}
        />
        <ol className="space-y-3">
          {reel.scenes.map((scene, index) => (
            <li key={index} className="border-border space-y-2 rounded-lg border p-3">
              <h4 className="text-sm font-medium">Scene {index + 1}</h4>
              <div className="grid gap-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
                <TextField
                  label="Time"
                  value={scene.timecode}
                  onChange={(timecode) => changeScene(index, { timecode })}
                />
                <TextField
                  label="Words on screen"
                  value={scene.onScreenText}
                  onChange={(onScreenText) => changeScene(index, { onScreenText })}
                />
                <TextField
                  className="sm:col-span-2"
                  label="What we see"
                  value={scene.visual}
                  rows={2}
                  onChange={(visual) => changeScene(index, { visual })}
                />
              </div>
            </li>
          ))}
        </ol>
        <TextField
          label="Voice"
          value={reel.voiceover}
          rows={5}
          onChange={(voiceover) => onChange({ ...reel, voiceover })}
        />
        <TextField
          label="Last words (call to action)"
          value={reel.cta}
          onChange={(cta) => onChange({ ...reel, cta })}
        />
      </fieldset>
    </div>
  );
}
