import type { Metadata } from 'next';
import { AiVideoStudio } from '@/modules/social/components/ai-video/ai-video-studio';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = {
  title: 'AI video',
};

export default function AiVideoPage() {
  return (
    <div>
      <PageHeader
        title="AI video"
        description="Make a voice, let a presenter speak it or make a short clip, then save the video for a post. Nothing is posted from here."
      />
      <AiVideoStudio />
    </div>
  );
}
