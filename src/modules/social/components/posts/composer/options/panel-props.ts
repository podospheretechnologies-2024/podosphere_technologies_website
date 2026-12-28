import type { ChannelOptions, OptionsPlatform } from '../../../../config/channel-options';
import type { ChannelItem } from '../../../../types/integration';
import type { PostMedia } from '../../../../types/post';

/** What every panel of extra channel fields gets, e.g. `ChannelOptionsPanelProps<'youtube'>`. */
export interface ChannelOptionsPanelProps<K extends OptionsPlatform> {
  /** As typed, so with spaces at the end; `{}` when nothing is filled in. It is cleaned on save. */
  value: NonNullable<ChannelOptions[K]>;
  /** Send the whole value: `onChange({ ...value, title })`. An undefined field is not set. */
  onChange: (value: NonNullable<ChannelOptions[K]>) => void;
  /** The channel these options are for. Two channels of one platform each have their own. */
  integration: ChannelItem;
  /** Media of the first item of the thread, the one that is published as the post. */
  media: PostMedia[];
  disabled: boolean;
}
