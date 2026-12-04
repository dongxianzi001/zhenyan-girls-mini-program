const addressService = require("../../services/address");
const { withTimeout } = require("../../utils/timeout");

Page({
  data: {
    addressId: "",
    editing: false,
    loading: false,
    loadError: "",
    addressLoaded: false,
    saving: false,
    savingSlow: false,
    saved: false,
    form: {
      receiverName: "",
      phone: "",
      province: "",
      city: "",
      district: "",
      detailAddress: "",
      postalCode: "",
      isDefault: false
    }
  },
  onLoad(options) {
    const addressId = String(options.id || "").trim();
    if (!addressId) {
      this.createRequestId = `addr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      return;
    }
    this.setData({ addressId, editing: true });
    wx.setNavigationBarTitle({ title: "编辑收货地址" });
    return this.loadAddress();
  },
  onUnload() { clearTimeout(this.saveTimer); },
  loadAddress() {
    if (this.data.loading || !this.data.addressId) return;
    this.setData({ loading: true, loadError: "", addressLoaded: false });
    return withTimeout(addressService.getAddress(this.data.addressId), 12000).then((result) => {
      if (!result || !result.address) throw new Error("地址信息不存在");
      this.setData({ form: result.address, loading: false, addressLoaded: true });
    }).catch((error) => {
      this.setData({ loading: false, loadError: error.message || "地址加载失败" });
    });
  },
  bindInput(event) {
    if (this.data.saving || this.data.saved) return;
    const field = event.currentTarget.dataset.field;
    const update = {};
    update["form." + field] = event.detail.value;
    this.setData(update);
  },
  bindRegionChange(event) {
    if (this.data.saving || this.data.saved) return;
    const region = event.detail.value || [];
    this.setData({
      "form.province": region[0] || "",
      "form.city": region[1] || "",
      "form.district": region[2] || ""
    });
  },
  bindDefaultChange(event) {
    if (this.data.saving || this.data.saved) return;
    this.setData({ "form.isDefault": Boolean(event.detail.value) });
  },
  saveAddress() {
    if (this.data.saving || this.data.loading || (this.data.editing && !this.data.addressLoaded)) {
      return;
    }
    if (this.data.saved) {
      wx.navigateBack();
      return;
    }
    this.setData({ saving: true, savingSlow: false });
    this.saveTimer = setTimeout(() => this.setData({ savingSlow: true }), 12000);
    const address = Object.assign({}, this.data.form);
    const service = this.data.editing
      ? addressService.updateAddress(this.data.addressId, address)
      : addressService.createAddress(address, this.createRequestId);
    service.then(() => {
      clearTimeout(this.saveTimer);
      this.setData({ saved: true, savingSlow: false });
      wx.showToast({ title: "保存成功", icon: "success" });
      setTimeout(() => wx.navigateBack({ fail: () => this.setData({ saving: false }) }), 400);
    }).catch((error) => {
      clearTimeout(this.saveTimer);
      this.setData({ saving: false, savingSlow: false });
      error = error || {};
      const uncertain = !["INVALID_REQUEST", "ADDRESS_NOT_FOUND", "ADDRESS_FORBIDDEN", "TEST_ENVIRONMENT_REQUIRED", "WECHAT_IDENTITY_NOT_AVAILABLE"].includes(error.code);
      wx.showToast({ title: error.code === "ADDRESS_REQUEST_CONFLICT" ? "请先到地址列表核对" : (uncertain ? "保存结果待核对，请重试" : error.message || "保存失败"), icon: "none" });
    });
  }
});
