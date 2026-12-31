import { parse, type DefaultTreeAdapterTypes as DOM } from 'parse5'
import type { Mode, Task } from '../types.ts'
import { get, put, singleFlight } from './idb.ts'

const origin = 'https://escapefromtarkov.fandom.com'
type Language = 'zh' | 'en'
const skipTags = new Set(
  'head script style iframe object embed svg math template noscript audio video form input button nav aside footer link meta'.split(
    ' ',
  ),
)
const skipClasses = new Set(
  'toc ambox infobox va-infobox reference references mw-references-wrap noprint mw-empty-elt ad ads advertisement stub magnify printfooter'.split(
    ' ',
  ),
)
const allowed = new Set(
  'p ul ol li dl dt dd strong b em i u small s sub sup code blockquote figure figcaption thead tbody tfoot tr td th caption'.split(
    ' ',
  ),
)
const titles = new Set(
  '攻略 指南 任务攻略 任务指南 任务流程 完成方法 步骤 任务步骤 注意事项 备注 提示 任務攻略 任務指南 步驟 注意事項 備註 guide notes walkthrough tips strategy'.split(
    ' ',
  ),
)
const compact = (s: string) => s.replace(/\s/g, '').toLowerCase()
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const attr = (n: DOM.Element, key: string) => n.attrs.find((a) => !a.namespace && a.name === key)?.value ?? ''
function skip(n: DOM.Element) {
  return (
    n.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
    skipTags.has(n.tagName) ||
    attr(n, 'role') === 'navigation' ||
    attr(n, 'aria-hidden') === 'true' ||
    n.attrs.some((a) => a.name === 'hidden') ||
    (n.tagName === 'a' && attr(n, 'href').includes('action=edit')) ||
    attr(n, 'class')
      .toLowerCase()
      .split(/\s+/)
      .some((c) => skipClasses.has(c) || /navbox|^(mw-editsection|mw-cite-|ad-|wikia-ad|fandom-ad)/.test(c))
  )
}
function text(n: DOM.Node): string {
  if ('value' in n) return n.value
  if ('tagName' in n && skip(n)) return ''
  return 'childNodes' in n ? n.childNodes.map(text).join('') : ''
}
function link(raw: string, lang: Language) {
  if (!/^(?:https:\/\/escapefromtarkov\.fandom\.com)?\/(?:zh\/)?wiki\//.test(raw) || raw.includes('\\'))
    return ''
  try {
    const url = new URL(lang === 'zh' && raw.startsWith('/wiki/') ? '/zh' + raw : raw, origin)
    if (
      url.origin === origin &&
      /^\/(zh\/)?wiki\//.test(url.pathname) &&
      !decodeURIComponent(url.pathname).includes('\\')
    )
      return url.href
  } catch {}
  return ''
}
function dimension(n: DOM.Element, key: string) {
  const raw = attr(n, key)
  return /^\d+$/.test(raw) && +raw <= 16384 ? +raw : 0
}
function imageSource(n: DOM.Element) {
  for (const key of ['data-src', 'src']) {
    let raw = attr(n, key).trim()
    if (raw.startsWith('//')) raw = 'https:' + raw
    if (
      !/^https:\/\/[^/@?#]+(?:\/|$)/i.test(raw) ||
      /[\\\r\n#]/.test(raw) ||
      new TextEncoder().encode(raw).length > 4096
    )
      continue
    try {
      const u = new URL(raw),
        host = u.hostname
      if (
        u.username ||
        u.password ||
        u.port ||
        host.length > 253 ||
        (host !== 'static.wikia.nocookie.net' &&
          !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+fandom\.com$/.test(host))
      )
        continue
      u.pathname = u.pathname.replace(
        /\/revision\/latest\/(?:scale-to-|thumbnail\/|smart\/).*$/,
        '/revision/latest',
      )
      if (/\.svg(?:\/revision\/latest)?$/i.test(decodeURIComponent(u.pathname))) continue
      return u.href
    } catch {}
  }
  return ''
}
type Section = { title: string; html: string }
type Builder = Section & { level: number; prose: string; images: string[]; screenshot: boolean }
function substantive(b: Builder) {
  if (b.screenshot) return true
  const s = compact(b.prose)
  if (
    [...s].length < 80 &&
    /待补充|暂无内容|暂无攻略|待完善|待翻译|尚未编写|尚无内容|小作品|underconstruction|comingsoon|thissectionisastub|tobeadded/.test(
      s,
    )
  )
    return false
  let weight = 0
  for (const c of s) weight += /\p{Script=Han}/u.test(c) ? 3 : /[\p{L}\p{Nd}]/u.test(c) ? 1 : 0
  return weight >= 12
}
function firstCell(n: DOM.Element): DOM.Element | undefined {
  if (['th', 'td'].includes(n.tagName)) return n
  for (const child of n.childNodes)
    if ('tagName' in child) {
      const cell = firstCell(child)
      if (cell) return cell
    }
}
// Parse off-DOM and rebuild markup. No upstream element or attribute is serialized.
function write(n: DOM.ChildNode, b: Builder, lang: Language): string {
  if ('value' in n) {
    if (['[edit]', '[编辑]'].includes(n.value.trim())) return ''
    b.prose += n.value
    return escape(n.value)
  }
  if (!('tagName' in n) || skip(n)) return ''
  const tag = n.tagName,
    classes = attr(n, 'class').split(/\s+/)
  if (tag === 'br') return '<br>'
  if (tag === 'img') {
    const src = imageSource(n),
      w = dimension(n, 'width'),
      h = dimension(n, 'height')
    if (!src || (w === 1 && h === 1 && !attr(n, 'data-src'))) return ''
    const alt = escape(attr(n, 'alt').trim() || '攻略配图')
    b.images.push(src)
    b.screenshot ||= w >= 180 || h >= 140
    const size = w > 1 && h > 1 ? ` width="${w}" height="${h}"` : ''
    return `<button type="button" class="wiki-image" aria-label="放大${alt}"><img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${escape(src)}" alt="${alt}"${size}></button>`
  }
  const children = (target = b) => n.childNodes.map((child) => write(child, target, lang)).join('')
  if (tag === 'table') {
    const cell = firstCell(n),
      title = cell ? text(cell).trim() : ''
    const related = ['Related Quest Items', '任务相关物品'].includes(title)
    const html = '<div class="wiki-table"><table>' + children(related ? { ...b } : b) + '</table></div>'
    return related ? '<details><summary>' + title + '</summary>' + html + '</details>' : html
  }
  const content = children()
  if (tag === 'a') {
    const href = link(attr(n, 'href').trim(), lang)
    if (href && !n.childNodes.some((c) => c.nodeName === 'img'))
      return `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${content}</a>`
  }
  if (tag === 'div' && classes.includes('gallerytext')) return '<small>' + content + '</small>'
  if (!allowed.has(tag) || (tag === 'li' && !['ol', 'ul'].includes(n.parentNode?.nodeName ?? '')))
    return content
  let extra = tag === 'ul' && classes.includes('gallery') ? ' class="wiki-gallery"' : ''
  const span = dimension(n, 'colspan')
  if ((tag === 'td' || tag === 'th') && span > 1 && span <= 32) extra = ' colspan="' + span + '"'
  return '<' + tag + extra + '>' + content + '</' + tag + '>'
}
export function extract(raw: string, lang: Language) {
  const sections: Section[] = [],
    images = new Set<string>()
  let b: Builder | undefined
  function flush() {
    if (b && substantive(b)) {
      sections.push({ title: b.title, html: b.html.trim() })
      b.images.forEach((src) => images.add(src))
    }
    b = undefined
  }
  function visit(n: DOM.ChildNode) {
    if ('tagName' in n) {
      if (skip(n)) return
      if (/^h[1-6]$/.test(n.tagName)) {
        const title = text(n)
            .trim()
            .replace(/\[(edit|编辑)\]$/, '')
            .trim(),
          level = Number(n.tagName[1])
        if (b && level > b.level) {
          b.html += '<h5>' + escape(title) + '</h5>'
          return
        }
        flush()
        if (titles.has(compact(title)))
          b = { title, level, prose: '', html: '', images: [], screenshot: false }
        return
      }
      if (['html', 'body', 'div', 'section', 'article', 'main'].includes(n.tagName)) {
        n.childNodes.forEach(visit)
        return
      }
    }
    if (b) b.html += write(n, b, lang)
  }
  parse(raw).childNodes.forEach(visit)
  flush()
  return { sections, images: [...images] }
}

type Page = { title: string; text: string; langlinks?: { lang: string; title: string }[] }
type Lookup = Pick<Task, 'name' | 'english' | 'wiki'>
const unavailable = '暂时无法读取 Wiki，请稍后重试'
async function page(lang: Language, title: string): Promise<Page | undefined> {
  if (!title || new TextEncoder().encode(title).length > 1024) return
  const query = new URLSearchParams({
    action: 'parse',
    page: title,
    prop: lang === 'zh' ? 'text' : 'text|langlinks',
    redirects: '1',
    format: 'json',
    formatversion: '2',
    disableeditsection: '1',
    origin: '*',
  })
  const response = await fetch(origin + (lang === 'zh' ? '/zh' : '') + '/api.php?' + query, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error(unavailable)
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > 4 << 20) throw new Error(unavailable)
  const result = JSON.parse(new TextDecoder().decode(bytes))
  if (['missingtitle', 'invalidtitle', 'nosuchpageid'].includes(result.error?.code)) return
  if (!result.parse?.title || typeof result.parse.text !== 'string') throw new Error(unavailable)
  return result.parse
}
const url = (lang: Language, title: string) =>
  origin + (lang === 'zh' ? '/zh' : '') + '/wiki/' + encodeURIComponent(title.replaceAll(' ', '_'))
async function fetchGuide(t: Lookup) {
  let english = t.english.trim(),
    failed = false
  try {
    english =
      decodeURIComponent(new URL(t.wiki).pathname.split('/wiki/').slice(1).join('/wiki/'))
        .replaceAll('_', ' ')
        .trim() || english
  } catch {}
  function guide(p: Page | undefined, language: Language) {
    if (!p) return
    const result = extract(p.text, language)
    if (result.sections.length)
      return {
        ...result,
        language,
        fallbackUsed: language === 'en',
        pageTitle: p.title,
        wikiUrl: url(language, p.title),
        enWikiUrl: url('en', english),
      }
  }
  const safePage = (lang: Language, title: string) =>
    page(lang, title).catch(() => {
      failed = true
      return undefined
    })
  const zh = t.name.trim(),
    direct = guide(await safePage('zh', zh), 'zh')
  if (direct) return direct
  const en = await safePage('en', english)
  if (en) {
    english = en.title
    const second = en.langlinks?.find((l) => l.lang === 'zh' && l.title && l.title !== zh)
    if (!failed && second) {
      const translated = guide(await safePage('zh', second.title), 'zh')
      if (translated) return translated
    }
    const fallback = guide(en, 'en')
    if (fallback) return fallback
  }
  throw new Error(failed ? unavailable : '中英文 Wiki 暂无可用攻略')
}
type Guide = Awaited<ReturnType<typeof fetchGuide>> & {
  updatedAt: number
  expiresAt: number
  cached: boolean
  stale: boolean
  warning?: string
}
const flight = singleFlight<Guide>()
export function getGuide(
  mode: Mode,
  id: string,
  refresh: boolean,
  lookup: () => Promise<Lookup | undefined>,
) {
  const key = 'guide:v1:' + mode + '/' + id
  return flight(key, async () => {
    const previous = await get<{ task: Lookup; guide: Guide }>(key)
    if (!refresh && previous && previous.guide.expiresAt > Date.now() / 1000)
      return { ...previous.guide, cached: true }
    try {
      const current = previous?.task ?? (await lookup())
      if (!current) throw new Error('未找到该模式下的任务')
      const { name, english, wiki } = current,
        task = { name, english, wiki }
      const result = await fetchGuide(task),
        updatedAt = Math.floor(Date.now() / 1000)
      const guide = { ...result, updatedAt, expiresAt: updatedAt + 86400, cached: false, stale: false }
      await put(key, { task, guide })
      return guide
    } catch (e) {
      if (!previous) throw e
      return {
        ...previous.guide,
        cached: true,
        stale: true,
        warning: 'Wiki 攻略更新失败，当前显示上次缓存的版本，内容可能已过时。',
      }
    }
  })
}
