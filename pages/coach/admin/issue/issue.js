// 释放优惠券额度：选分销商（上一页已勾选）、选有效非隐藏券模板、定每人张数。requestId 随页面生成，重复提交不会重复建批次
const api = require('../../common/api.js')
const base = require('../../common/page-base.js')

function newRequestId() { return 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) }

function formatValidity(t) {
  if (!t) return ''
  if (t.validityText) return t.validityText
  if (t.expire_date) return '有效期至 ' + String(t.expire_date).slice(0, 10)
  if (t.available_days && Number(t.available_days) > 0) return '领取后 ' + t.available_days + ' 天有效'
  return '长期有效'
}

function decorateTemplate(t) {
  return Object.assign({}, t, {
    bizTypeText: t.bizTypeText || (t.biz_type ? String(t.biz_type).trim() : '未设业务类型'),
    validityText: formatValidity(t),
    rules: Array.isArray(t.rules) ? t.rules : []
  })
}

function filterTemplates(templates, keyword) {
  const k = String(keyword || '').trim().toLowerCase()
  if (!k) return templates
  return templates.filter(t =>
    String(t.name || '').toLowerCase().indexOf(k) >= 0 ||
    String(t.bizTypeText || '').toLowerCase().indexOf(k) >= 0 ||
    String(t.memo || '').toLowerCase().indexOf(k) >= 0 ||
    (t.rules || []).some(r => String(r.summary || '').toLowerCase().indexOf(k) >= 0)
  )
}

Page({
  data: {
    blocked: '', coaches: [], templates: [], filteredTemplates: [],
    tplIdx: -1, selectedTemplate: null, pickingTemplate: false, tplKeyword: '',
    count: 10, memo: '', sending: false, doneText: ''
  },

  onLoad(options) {
    this.ids = String((options && options.ids) || '').split(',').filter(Boolean).map(Number)
    this.requestId = newRequestId()
    base.boot(this, 'admin').then(() => this.load()).catch(() => {})
  },

  load() {
    return Promise.all([api.listCoaches(), api.listCouponTemplates()]).then(([list, tpl]) => {
      const coaches = (list.coaches || []).map(r => r.coach).filter(c => this.ids.indexOf(c.id) >= 0 && c.valid)
      const templates = (tpl.templates || []).map(decorateTemplate)
      this.setData({ coaches, templates, filteredTemplates: templates })
    }).catch(base.fail)
  },

  onOpenTemplatePicker() {
    this.setData({ pickingTemplate: true, tplKeyword: '', filteredTemplates: this.data.templates })
  },
  onCloseTemplatePicker() {
    this.setData({ pickingTemplate: false })
  },
  onTplSearch(e) {
    const tplKeyword = e.detail.value
    this.setData({ tplKeyword, filteredTemplates: filterTemplates(this.data.templates, tplKeyword) })
  },
  onSelectTemplate(e) {
    const id = Number(e.currentTarget.dataset.id)
    const idx = this.data.templates.findIndex(t => t.id === id)
    if (idx < 0) return
    this.setData({ tplIdx: idx, selectedTemplate: this.data.templates[idx], pickingTemplate: false })
  },
  onTemplate(e) {
    const idx = Number(e.detail.value)
    const tpl = this.data.templates[idx] || null
    this.setData({ tplIdx: tpl ? idx : -1, selectedTemplate: tpl })
  },
  onMinus() { const n = Number(this.data.count) || 1; if (n > 1) this.setData({ count: n - 1 }) },
  onPlus() { const n = Number(this.data.count) || 1; if (n < 500) this.setData({ count: n + 1 }) },
  onCountInput(e) {
    const raw = String(e.detail.value || '').replace(/\D+/g, '')
    if (!raw) { this.setData({ count: '' }); return }
    const n = Math.min(500, Math.max(1, Number(raw)))
    this.setData({ count: n })
  },
  onMemo(e) { this.setData({ memo: e.detail.value }) },
  onRemove(e) {
    const id = e.currentTarget.dataset.id
    this.setData({ coaches: this.data.coaches.filter(c => c.id !== id) })
  },

  onSend() {
    const d = this.data
    if (d.sending) return
    if (!d.coaches.length) { wx.showToast({ title: '请选择要释放额度的分销商', icon: 'none' }); return }
    const tpl = d.selectedTemplate || (d.tplIdx >= 0 ? d.templates[d.tplIdx] : null)
    if (!tpl) { wx.showToast({ title: '请选择优惠券模板', icon: 'none' }); return }
    const count = Number(d.count)
    if (!Number.isInteger(count) || count < 1 || count > 500) {
      wx.showToast({ title: '请输入 1～500 之间的张数', icon: 'none' }); return
    }
    base.confirm('确认释放额度', '给 ' + d.coaches.length + ' 位分销商各释放 ' + count + ' 张「' + tpl.name + '」，共 ' + d.coaches.length * count + ' 张。', '确认释放').then(ok => {
      if (!ok) return
      this.setData({ sending: true })
      return api.releaseCouponQuota(d.coaches.map(c => c.id), tpl.id, count, d.memo || '', this.requestId).then(r => {
        const idsText = (r.batches || []).filter(b => !b.repeated).map(b => '#' + b.batchId).join('、')
        this.setData({
          sending: false,
          doneText: '已释放 ' + r.released + ' 个批次（共 ' + r.totalCount + ' 张' + (idsText ? '，批次 ' + idsText : '') + '）'
            + (r.skipped ? '；' + r.skipped + ' 位之前已释放过，已跳过' : '')
        })
        base.done('已释放')
      }).catch(err => { this.setData({ sending: false }); base.fail(err) })
    })
  }
})
