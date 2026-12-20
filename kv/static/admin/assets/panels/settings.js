/* 站点设置：分组表单，保存时只提交可以编辑的字段。 */

import { html, formValues } from '/static/shared/js/dom.js';
import { checkField, selectField, textField, textareaField } from '../components/form.js';
import { openMediaPicker } from '../components/media-picker.js';
import { toast } from '../ui.js';

export const title = '设置';

const LANGS = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en', label: 'English' },
];

export async function render({ api, open, refreshSite }) {
  const { settings } = await api.get('/api/admin/settings');

  return {
    html: html`
      <form id="settings-form" class="settings-form">
        <div class="panel-head">
          <div><h1>设置</h1><p class="muted">修改后立即对前台生效</p></div>
          <button class="btn primary" type="submit">保存</button>
        </div>

        <section class="form-section">
          <h2 class="panel-title">站点信息</h2>
          <div class="field-grid">
            ${textField({ name: 'site_title', label: '站点标题', value: settings.site_title })}
            ${textField({ name: 'site_subtitle', label: '副标题', value: settings.site_subtitle })}
            ${textField({ name: 'site_author', label: '作者', value: settings.site_author })}
            ${selectField({ name: 'site_language', label: '语言', value: settings.site_language, options: LANGS })}
            ${textField({ name: 'site_accent', label: '主题色', value: settings.site_accent, type: 'color' })}
            ${textField({ name: 'posts_per_page', label: '每页文章数', value: settings.posts_per_page, type: 'number' })}
          </div>
          ${textareaField({ name: 'site_description', label: '站点描述（SEO）', value: settings.site_description })}
          <div class="field-grid">
            ${textField({ name: 'footer_text', label: '页脚文字', value: settings.footer_text })}
            ${textField({ name: 'icp_number', label: '备案号', value: settings.icp_number })}
          </div>
        </section>

        <section class="form-section">
          <h2 class="panel-title">头像与社交</h2>
          <div class="field-grid">
            ${textField({ name: 'site_avatar', label: '头像地址', value: settings.site_avatar })}
            ${textField({ name: 'social_github', label: 'GitHub', value: settings.social_github })}
            ${textField({ name: 'social_email', label: '邮箱', value: settings.social_email })}
          </div>
          <button class="btn small" type="button" data-pick-avatar>从媒体库选择头像</button>
        </section>

        <section class="form-section">
          <h2 class="panel-title">评论</h2>
          ${checkField({ name: 'comments_enabled', label: '开启评论', checked: settings.comments_enabled })}
          ${checkField({ name: 'comments_need_review', label: '评论先审后发', checked: settings.comments_need_review })}
          ${checkField({ name: 'allow_guest_comments', label: '允许游客评论（无需登录）', checked: settings.allow_guest_comments })}
        </section>

        <section class="form-section" id="password-section">
          <h2 class="panel-title">修改密码</h2>
          <div class="field-grid">
            ${textField({ name: 'current_password', label: '当前密码', type: 'password' })}
            ${textField({ name: 'new_password', label: '新密码（至少 10 位）', type: 'password' })}
          </div>
          <button class="btn" type="button" data-change-password>更新密码</button>
        </section>
      </form>`,
    setup(root) {
      root.querySelector('[data-pick-avatar]').addEventListener('click', () => {
        openMediaPicker(api, (url) => {
          root.querySelector('[name="site_avatar"]').value = url;
          toast('头像已选择，记得保存');
        });
      });

      root.querySelector('[data-change-password]').addEventListener('click', async () => {
        const form = root.querySelector('#password-section');
        const current = form.querySelector('[name="current_password"]').value;
        const next = form.querySelector('[name="new_password"]').value;
        if (!current || !next) {
          toast('请填写当前密码与新密码', 'error');
          return;
        }
        try {
          await api.post('/api/auth/password', { current_password: current, new_password: next });
          form.querySelectorAll('input').forEach((input) => { input.value = ''; });
          toast('密码已更新');
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      root.querySelector('#settings-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const raw = formValues(event.target);
        const payload = {
          ...raw,
          posts_per_page: Number(raw.posts_per_page) || 10,
        };
        try {
          await api.put('/api/admin/settings', payload);
          await refreshSite();
          toast('已保存');
          open('settings');
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    },
  };
}
