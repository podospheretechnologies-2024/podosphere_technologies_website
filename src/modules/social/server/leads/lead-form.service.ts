import 'server-only';
import type { SocialIntegration, SocialLeadForm } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { graphConfig } from '../inbox/meta-channel';
import { graphGet, graphGetAll } from '../integrations/providers/meta/graph-client';
import { errorText, readLeadData } from './lead-graph';

const FORM_FIELDS = 'id,name,status,leads_count';
const FORMS_PER_CALL = 100;
const MAX_FORM_PAGES = 3;

interface GraphForm {
  id: string;
  name?: string;
  status?: string;
  leads_count?: number;
}

function saveForm(page: SocialIntegration, form: GraphForm): Promise<SocialLeadForm> {
  const key = { integrationId: page.id, formId: form.id };
  const data = {
    name: (form.name?.trim() || `Form ${form.id}`).slice(0, 255),
    status: form.status?.slice(0, 24) ?? null,
    leadsCount: Number.isInteger(form.leads_count) ? form.leads_count : null,
  };
  return prisma.socialLeadForm.upsert({
    where: { integrationId_formId: key },
    create: { ...key, organizationId: page.organizationId, ...data },
    update: data,
  });
}

export const leadFormService = {
  /** Saves the lead forms of a Page and returns them. Throws when Meta does not let us read them. */
  async syncForms(page: SocialIntegration): Promise<SocialLeadForm[]> {
    const forms = await readLeadData(page.organizationId, page, (token) =>
      graphGetAll<GraphForm>(
        graphConfig(),
        `${page.internalId}/leadgen_forms`,
        token,
        { fields: FORM_FIELDS, limit: FORMS_PER_CALL },
        { maxPages: MAX_FORM_PAGES }
      )
    );
    const saved: SocialLeadForm[] = [];
    for (const form of forms) saved.push(await saveForm(page, form));
    return saved;
  },

  /** The form's name, when we have it. Asks Meta nothing. */
  async knownName(integrationId: string, formId: string): Promise<string | null> {
    const form = await prisma.socialLeadForm.findUnique({
      where: { integrationId_formId: { integrationId, formId } },
      select: { name: true },
    });
    return form?.name ?? null;
  },

  /** Asks Meta for a form we do not know yet and saves it, for namesByFormId. Never throws. */
  async learnForm(page: SocialIntegration, formId: string): Promise<void> {
    try {
      const form = await readLeadData(page.organizationId, page, (token) =>
        graphGet<GraphForm>(graphConfig(), formId, token, { fields: FORM_FIELDS })
      );
      await saveForm(page, { ...form, id: formId });
    } catch (error) {
      console.warn(`[leads] could not read the name of form ${formId}: ${errorText(error)}`);
    }
  },

  /** Names of forms by their Meta id, for leads saved before we kept the name with the lead. */
  async namesByFormId(organizationId: string, formIds: string[]): Promise<Map<string, string>> {
    if (formIds.length === 0) return new Map();
    const forms = await prisma.socialLeadForm.findMany({
      where: { organizationId, formId: { in: [...new Set(formIds)] } },
      select: { formId: true, name: true },
    });
    return new Map(forms.map((form) => [form.formId, form.name]));
  },
};
