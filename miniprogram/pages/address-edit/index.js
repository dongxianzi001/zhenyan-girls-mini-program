const addressService = require("../../services/address");

Page({
  data: {
    addressId: "",
    editing: false,
    loading: false,
    saving: false,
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
      return;
    }
    this.setData({ addressId, editing: true, loading: true });
    wx.setNavigationBarTitle({ title: "编辑收货地址" });
    addressService.getAddress(addressId).then((result) => {
      this.setData({ form: result.address, loading: false });
    }).catch((error) => {
      this.setData({ loading: false });
      wx.showToast({ title: error.message || "地址加载失败", icon: "none" });
    });
  },
  bindInput(event) {
    const field = event.currentTarget.dataset.field;
    const update = {};
    update["form." + field] = event.detail.value;
    this.setData(update);
  },
  bindRegionChange(event) {
    const region = event.detail.value || [];
    this.setData({
      "form.province": region[0] || "",
      "form.city": region[1] || "",
      "form.district": region[2] || ""
    });
  },
  bindDefaultChange(event) {
    this.setData({ "form.isDefault": Boolean(event.detail.value) });
  },
  saveAddress() {
    if (this.data.saving) {
      return;
    }
    this.setData({ saving: true });
    const service = this.data.editing
      ? addressService.updateAddress(this.data.addressId, this.data.form)
      : addressService.createAddress(this.data.form);
    service.then(() => {
      wx.showToast({ title: "保存成功", icon: "success" });
      setTimeout(() => wx.navigateBack(), 400);
    }).catch((error) => {
      wx.showToast({ title: error.message || "保存失败", icon: "none" });
    }).finally(() => {
      this.setData({ saving: false });
    });
  }
});
