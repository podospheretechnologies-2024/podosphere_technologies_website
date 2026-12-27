import { Input } from '@/shared/components/ui/input';
import { YOUTUBE_TITLE_MAX_LENGTH } from '../../../../config/channel-options';
import { PanelFrame } from './panel-frame';
import type { ChannelOptionsPanelProps } from './panel-props';

/** Extra fields of a YouTube video. */
export function YouTubePanel({
  value,
  onChange,
  integration,
  disabled,
}: ChannelOptionsPanelProps<'youtube'>) {
  return (
    <PanelFrame integration={integration}>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Video title</span>
        <Input
          value={value.title ?? ''}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
          maxLength={YOUTUBE_TITLE_MAX_LENGTH}
          placeholder="Without a title, the start of the post text is used"
          disabled={disabled}
        />
      </label>
    </PanelFrame>
  );
}
