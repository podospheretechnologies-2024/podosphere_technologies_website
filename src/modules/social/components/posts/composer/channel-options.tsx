'use client';

import type { ComponentType } from 'react';
import {
  optionsPlatform,
  type ChannelOptions,
  type OptionsPlatform,
} from '../../../config/channel-options';
import type { ChannelItem } from '../../../types/integration';
import type { PostMedia } from '../../../types/post';
import { InstagramPanel } from './options/instagram-panel';
import { LinkedInPanel } from './options/linkedin-panel';
import type { ChannelOptionsPanelProps } from './options/panel-props';
import { PinterestPanel } from './options/pinterest-panel';
import { YouTubePanel } from './options/youtube-panel';

/** Options by channel id. */
export type OptionsByChannel = Record<string, ChannelOptions | undefined>;

const PANELS: { [K in OptionsPlatform]: ComponentType<ChannelOptionsPanelProps<K>> } = {
  youtube: YouTubePanel,
  pinterest: PinterestPanel,
  linkedin: LinkedInPanel,
  instagram: InstagramPanel,
};

interface ChannelOptionsAreaProps {
  /** The selected channels; those without options show nothing. */
  channels: ChannelItem[];
  value: OptionsByChannel;
  onChange: (channelId: string, options: ChannelOptions) => void;
  media: PostMedia[];
  disabled: boolean;
}

/** The fields that only one platform has, for each selected channel of that platform. */
export function ChannelOptionsArea({
  channels,
  value,
  onChange,
  media,
  disabled,
}: ChannelOptionsAreaProps) {
  return channels.map((channel) => {
    const platform = optionsPlatform(channel.providerIdentifier);
    return (
      platform && (
        <ChannelPanel
          key={channel.id}
          platform={platform}
          channel={channel}
          options={value[channel.id]}
          onChange={(options) => onChange(channel.id, options)}
          media={media}
          disabled={disabled}
        />
      )
    );
  });
}

function ChannelPanel<K extends OptionsPlatform>({
  platform,
  channel,
  options,
  onChange,
  media,
  disabled,
}: {
  platform: K;
  channel: ChannelItem;
  options: ChannelOptions | undefined;
  onChange: (options: ChannelOptions) => void;
  media: PostMedia[];
  disabled: boolean;
}) {
  const Panel: ComponentType<ChannelOptionsPanelProps<K>> = PANELS[platform];
  return (
    <Panel
      value={(options?.[platform] ?? {}) as NonNullable<ChannelOptions[K]>}
      onChange={(next) => onChange({ [platform]: next })}
      integration={channel}
      media={media}
      disabled={disabled}
    />
  );
}
