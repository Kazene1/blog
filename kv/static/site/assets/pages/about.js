/* 关于页：站点介绍 + 统计 + 社交入口。 */

import { html, icon } from '/static/shared/js/dom.js';
import { sidebarPanels } from '../components/panel.js';

export async function renderAbout({ data, site }) {
  const [recent, tags, firstPage] = await Promise.all([
    data.recent(),
    data.tags(),
    data.posts('?page=1'),
  ]);

  const links = [];
  if (site.social_github) {
    links.push(html`<a class="btn" href="${site.social_github}" target="_blank" rel="noopener noreferrer">${icon('github')} GitHub</a>`);
  }
  if (site.social_email) {
    links.push(html`<a class="btn" href="mailto:${site.social_email}">${icon('mail')} 邮件</a>`);
  }
  links.push(html`<a class="btn" href="/rss.xml">${icon('rss')} RSS</a>`);

  return {
    nav: 'about',
    breadcrumb: [{ label: '首页', href: '/' }, { label: '关于' }],
    title: `关于 · ${site.site_title}`,
    description: site.site_description,
    html: html`<h1 class="page-title">关于</h1>
      <p class="page-desc">${site.site_subtitle || site.site_title}</p>
      <div class="about-card">
        <h2>${site.site_title}</h2>
        <p>${site.site_description || '这里还没有介绍。'}</p>
        <div class="post-meta">
          <span class="meta-item">${icon('info')}<span>${firstPage.total} 篇文章</span></span>
          ${site.site_author ? html`<span class="meta-item">${icon('tag')}<span>${site.site_author}</span></span>` : ''}
        </div>
        <div class="about-links">${links}</div>
      </div>`,
    panel: sidebarPanels({ recent, tags }),
  };
}
