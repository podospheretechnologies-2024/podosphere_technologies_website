import type {
  PortalPlugAutoReply,
  PortalPlugsSummary,
} from '@/modules/social/server/portal/portal-plugs.service';

function OnOff({ active }: { active: boolean }) {
  return (
    <span
      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
        active ? 'bg-emerald-50 text-emerald-800' : 'bg-surface-muted text-muted-foreground'
      }`}
    >
      {active ? 'On' : 'Off'}
    </span>
  );
}

/** A `regex` rule is written in code, so the client reads what it does and not the code. */
function whenText({ matchType, pattern }: PortalPlugAutoReply): string {
  return matchType === 'keyword'
    ? `A message with “${pattern}” in it`
    : 'A message that fits a rule of your team';
}

function answerText({ replyType, replyText, templateName }: PortalPlugAutoReply): string {
  if (replyType !== 'template') return replyText?.trim() || 'No answer is written yet.';
  const name = templateName?.replaceAll('_', ' ').trim();
  return `A ready WhatsApp message${name ? ` called “${name}”` : ''}`;
}

function AutoReply({ rule }: { rule: PortalPlugAutoReply }) {
  const { businessHoursEnabled, businessHoursStart, businessHoursEnd } = rule;
  return (
    <article className="border-border bg-surface rounded-xl border p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="text-foreground min-w-0 truncate text-sm font-semibold">{rule.name}</p>
        <OnOff active={rule.active} />
      </div>
      <dl className="mt-3 space-y-2 text-sm">
        <div>
          <dt className="text-muted-foreground text-xs">Someone writes</dt>
          <dd className="text-foreground break-words">{whenText(rule)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">We answer</dt>
          <dd className="bg-surface-muted text-foreground mt-1 rounded-lg px-3 py-2 break-words whitespace-pre-wrap">
            {answerText(rule)}
          </dd>
        </div>
      </dl>
      {businessHoursEnabled && businessHoursStart && businessHoursEnd ? (
        <p className="text-muted-foreground mt-3 text-xs">
          Only between {businessHoursStart} and {businessHoursEnd}.
        </p>
      ) : null}
    </article>
  );
}

export function PortalPlugsPanel({ data }: { data: PortalPlugsSummary }) {
  const empty = data.autoReplies.length === 0 && data.autoPosts.length === 0;

  return (
    <>
      <div className="mb-8">
        <h2 className="text-foreground text-2xl font-bold">Automatic replies</h2>
        <p className="text-muted-foreground mt-1">
          What is answered and posted for you by itself. Ask your team if you want to change
          something.
        </p>
      </div>

      {empty ? (
        <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
          Nothing is answered or posted by itself yet.
        </div>
      ) : (
        <div className="space-y-8">
          <section>
            <h3 className="text-foreground mb-3 text-lg font-semibold">On WhatsApp</h3>
            {data.autoReplies.length === 0 ? (
              <div className="border-border bg-surface text-muted-foreground rounded-xl border p-8 text-center text-sm">
                No automatic replies yet.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {data.autoReplies.map((rule) => (
                  <AutoReply key={rule.id} rule={rule} />
                ))}
              </div>
            )}
          </section>

          <section>
            <h3 className="text-foreground mb-3 text-lg font-semibold">Automatic posts</h3>
            {data.autoPosts.length === 0 ? (
              <div className="border-border bg-surface text-muted-foreground rounded-xl border p-8 text-center text-sm">
                No automatic posts yet.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {data.autoPosts.map((post) => (
                  <article
                    key={post.id}
                    className="border-border bg-surface rounded-xl border p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-foreground min-w-0 truncate text-sm font-semibold">
                        {post.title}
                      </p>
                      <OnOff active={post.active} />
                    </div>
                    <p className="text-muted-foreground mt-3 text-xs">
                      A post is made from each new article in this feed.
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
