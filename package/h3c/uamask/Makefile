# UA-Mask, HTTP User-Agent rewriting transparent proxy
# (https://github.com/Zesuy/UA-Mask), packaged from the release tarball.
# Its init script picks nftables (fw4) or iptables at run time. The default
# bypass list adds 10.0.0.0/8 and 100.64.0.0/10, where campus login portals
# usually are.

include $(TOPDIR)/rules.mk

PKG_NAME:=UAmask
PKG_VERSION:=0.4.3
PKG_RELEASE:=1

PKG_SOURCE:=$(PKG_NAME)-$(PKG_VERSION).tar.gz
PKG_SOURCE_URL:=https://codeload.github.com/Zesuy/UA-Mask/tar.gz/v$(PKG_VERSION)?
PKG_HASH:=10d11943114ef12603fd74212f1a1521839d433bdba91e158155e90e32a0e218
PKG_BUILD_DIR:=$(BUILD_DIR)/UA-Mask-$(PKG_VERSION)

PKG_LICENSE:=GPL-3.0-only
PKG_LICENSE_FILES:=LICENSE

PKG_BUILD_DEPENDS:=golang/host
PKG_BUILD_PARALLEL:=1
PKG_BUILD_FLAGS:=no-mips16

GO_PKG:=UAmask
GO_PKG_BUILD_PKG:=UAmask
GO_PKG_LDFLAGS_X:=main.version=$(PKG_VERSION)

include $(INCLUDE_DIR)/package.mk
include $(TOPDIR)/feeds/packages/lang/golang/golang-package.mk

define Package/UAmask
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Web Servers/Proxies
  TITLE:=Transparent proxy that rewrites the HTTP User-Agent
  URL:=https://github.com/Zesuy/UA-Mask
  DEPENDS:=$(GO_ARCH_DEPENDS) +luci-compat +kmod-nft-nat
endef

define Package/UAmask/description
  Small transparent proxy that replaces the User-Agent of LAN HTTP traffic.
endef

define Package/UAmask/conffiles
/etc/config/UAmask
endef

# upstream keeps the Go sources in src/ next to go.mod
define Build/Prepare
	$(call Build/Prepare/Default)
	$(CP) $(PKG_BUILD_DIR)/src/*.go $(PKG_BUILD_DIR)/
	rm -rf $(PKG_BUILD_DIR)/src
	sed -i "s|option bypass_ips '.*'|option bypass_ips '10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 224.0.0.0/4'|" \
		$(PKG_BUILD_DIR)/files/UAmask.uci
endef

define Package/UAmask/install
	$(INSTALL_DIR) $(1)/usr/bin $(1)/etc/init.d $(1)/etc/config
	$(INSTALL_BIN) $(GO_PKG_BUILD_BIN_DIR)/UAmask $(1)/usr/bin/UAmask
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/files/UAmask.init $(1)/etc/init.d/UAmask
	$(INSTALL_CONF) $(PKG_BUILD_DIR)/files/UAmask.uci $(1)/etc/config/UAmask
	$(INSTALL_DIR) $(1)/usr/lib/lua/luci/model/cbi $(1)/usr/lib/lua/luci/controller
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/files/luci/cbi.lua $(1)/usr/lib/lua/luci/model/cbi/UAmask.lua
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/files/luci/controller.lua $(1)/usr/lib/lua/luci/controller/UAmask.lua
endef

$(eval $(call GoBinPackage,UAmask))
$(eval $(call BuildPackage,UAmask))
