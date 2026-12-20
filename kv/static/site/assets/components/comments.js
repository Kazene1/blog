/* 评论区：列表 + 表单 + 提交反馈。事件只在挂载后绑定一次。 */

import { html, qs } from '/static/shared/js/dom.js';
import { formatDate } from '/static/shared/js/format.js';

export function commentsSection(post) {
  if (!post.comments_open) return '';
  const items = post.comments || [];
  return html`<section class="comments" id="comments">
    <h2>评论 · ${items.length}</h2>
    ${items.length ? html`<ul class="comment-list">${items.map((comment) => html`
      <li class="comment">
        <div class="comment-head">
          <span class="comment-author">${comment.website
            ? html`<a href="${comment.website}" target="_blank" rel="nofollow noopener noreferrer">${comment.author}</a>`
            : comment.author}</span>
          <span class="comment-time">${formatDate(comment.created_at)}</span>
        </div>
        <p class="comment-body">${comment.content}</p>
      </li>`)}</ul>` : html`<p class="no-comments">还没有评论，来说点什么吧。</p>`}

    <form class="comment-form" id="comment-form" novalidate>
      <h3>写下你的想法</h3>
      <div class="field-row">
        <div class="field"><label for="c-author">昵称 *</label>
          <input id="c-author" name="author" maxlength="40" required></div>
        <div class="field"><label for="c-email">邮箱（不公开）</label>
          <input id="c-email" name="email" type="email" maxlength="200"></div>
        <div class="field"><label for="c-site">网站</label>
          <input id="c-site" name="website" type="url" maxlength="300" placeholder="https://"></div>
      </div>
      <div class="field"><label for="c-content">内容 *</label>
        <textarea id="c-content" name="content" maxlength="2000" required></textarea></div>
      <div class="hp" aria-hidden="true"><label for="c-hp">请勿填写</label>
        <input id="c-hp" name="hp" tabindex="-1" autocomplete="off"></div>
      <div class="form-foot">
        <span class="form-note">支持纯文本，提交后可能需要审核。</span>
        <button class="btn primary" type="submit">提交评论</button>
      </div>
      <div id="comment-notice" hidden></div>
    </form>
  </section>`;
}

export function bindComments(post, { data, onApproved }) {
  const form = qs('#comment-form');
  if (!form) return;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const notice = qs('#comment-notice');
    const button = form.querySelector('button[type="submit"]');
    const payload = {
      post_slug: post.slug,
      author: form.author.value.trim(),
      email: form.email.value.trim(),
      website: form.website.value.trim(),
      content: form.content.value.trim(),
      hp: form.hp.value,
    };

    if (!payload.author || !payload.content) {
      notice.hidden = false;
      notice.className = 'notice error';
      notice.textContent = '昵称和内容不能为空。';
      return;
    }

    button.disabled = true;
    try {
      const result = await data.submitComment(payload);
      notice.hidden = false;
      notice.className = 'notice';
      notice.textContent = result.message || '评论已提交。';
      form.reset();
      if (result.status === 'approved' && onApproved) onApproved();
    } catch (error) {
      notice.hidden = false;
      notice.className = 'notice error';
      notice.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}
