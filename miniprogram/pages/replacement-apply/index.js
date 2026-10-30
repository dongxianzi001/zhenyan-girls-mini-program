const replacementService = require("../../services/replacement");
Page({
  data: { members: [], selectedIndex: -1, replacementKeyword: "", replacementUser: null, reason: "不再参与", remark: "", loading: true, submitting: false, error: "" },
  onLoad() { this.loadMembers(); },
  async loadMembers() { this.setData({ loading: true, error: "" }); try { const result = await replacementService.getEligibleOriginalMembers(); this.setData({ members: result.list || [], selectedIndex: -1, loading: false }); } catch (error) { this.setData({ loading: false, error: error.message || "成员加载失败" }); } },
  chooseMember(event) { this.setData({ selectedIndex: Number(event.detail.value) }); },
  inputKeyword(event) { this.setData({ replacementKeyword: event.detail.value, replacementUser: null }); },
  inputReason(event) { this.setData({ reason: event.detail.value }); },
  inputRemark(event) { this.setData({ remark: event.detail.value }); },
  async lookupReplacement() { const keyword = String(this.data.replacementKeyword || "").trim(); if (!keyword) return wx.showToast({ title: "请输入用户ID或邀请码", icon: "none" }); try { wx.showLoading({ title: "查询中" }); const result = await replacementService.lookupReplacementUser(keyword); if (result.bound) return wx.showToast({ title: "该用户已有正式上级", icon: "none" }); this.setData({ replacementUser: result.user }); } catch (error) { wx.showToast({ title: error.message || "查询失败", icon: "none" }); } finally { wx.hideLoading(); } },
  async submit() { const original = this.data.members[this.data.selectedIndex]; const replacement = this.data.replacementUser; if (!original || !replacement) return wx.showToast({ title: "请选择原成员并确认新成员", icon: "none" }); const confirmed = await new Promise((resolve) => wx.showModal({ title: "确认提交", content: "顶替激活不会转移历史订单、业绩或奖励，也不会产生新订单或奖励。", success: (result) => resolve(result.confirm) })); if (!confirmed) return; this.setData({ submitting: true }); try { await replacementService.submitReplacementRequest({ originalUserId: original._id, replacementUserId: replacement._id, reason: this.data.reason, remark: this.data.remark, clientRequestId: `replacement-${Date.now()}` }); wx.showToast({ title: "申请已提交", icon: "success" }); setTimeout(() => wx.navigateBack(), 700); } catch (error) { wx.showToast({ title: error.message || "提交失败", icon: "none" }); } finally { this.setData({ submitting: false }); } }
});
