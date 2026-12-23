import { z } from '@koma/protocol'
import { shallowRef } from 'vue'

const stageTitle = document.title
const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
const stageIcon = favicon.getAttribute('href')!

type WorkIdentity = { appId: string; title: string }
const link = z.object({
  label: z.string().trim().min(1),
  url: z.url({ protocol: /^https?$/ }),
  icon: z.enum(['github', 'website', 'book-open', 'messages', 'link']).catch('link'),
})
const product = z.object({
  title: z.string().trim().min(1).optional(),
  icon: z.string().regex(/^\/(?:[\w-]+\/)*[\w.-]+\.(svg|png|webp|ico)$/i).optional().catch(undefined),
  links: z.array(link.nullable().catch(null)).catch([]).transform(items => items.filter(item => item !== null)),
})
const config = z.object({
  stage: product.optional(),
  works: z.record(z.string(), product).optional(),
})
const products = shallowRef<z.infer<typeof config>>({})

// The launcher and the game can start from the catalog while optional branding loads.
async function loadBranding() {
  const response = await fetch('/branding.json', { cache: 'no-cache' })
  if (response.ok) products.value = config.parse(await response.json())
}
void loadBranding().catch(() => console.warn('无法读取 branding.json，使用默认标题和图标。'))

export function productBrand(work?: WorkIdentity) {
  const profile = work ? products.value.works?.[work.appId] : products.value.stage
  return {
    title: profile?.title ?? work?.title ?? stageTitle,
    icon: profile?.icon,
    links: profile?.links ?? [],
  }
}

export function setTabBrand(work?: WorkIdentity) {
  const brand = productBrand(work)
  document.title = brand.title
  favicon.href = brand.icon ?? products.value.stage?.icon ?? stageIcon
}
