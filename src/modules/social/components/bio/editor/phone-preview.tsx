import type { PublicBioPage } from '../../../types/bio';
import { BioPageView } from '../public/bio-page-view';

/** The public page itself on a phone of 390 pixels wide, drawn smaller. Nothing in it can be tapped. */
export function PhonePreview({ page }: { page: PublicBioPage }) {
  return (
    <section aria-label="Preview" className="flex flex-col items-center gap-2">
      <div className="border-foreground/80 h-[40rem] w-[20.5rem] overflow-hidden rounded-[2.25rem] border-[6px] bg-white">
        <div className="h-full [scrollbar-width:none] overflow-y-auto">
          <div inert className="flex min-h-full w-[390px] [zoom:0.81] flex-col">
            <BioPageView page={page} />
          </div>
        </div>
      </div>
      <p className="text-muted-foreground text-xs">Live preview, with changes that are not saved</p>
    </section>
  );
}
