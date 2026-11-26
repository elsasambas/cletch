// Build with Visual Studio's x64 or ARM64 Native Tools prompt.
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <fwpmu.h>
#include <netioapi.h>
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>
#pragma comment(lib, "fwpuclnt.lib")
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "iphlpapi.lib")

namespace {
GUID providerKey = {0xa123344b, 0x75ab, 0x46ea, {0x97,0xb3,0x29,0xa9,0x98,0x42,0x70,0x9c}};
GUID layerKey = {0x03315366, 0x5c42, 0x4e1e, {0xb6,0x53,0xcd,0x91,0xc5,0x12,0x8e,0xfc}};
wchar_t name[] = L"Privacy Desk";

void check(DWORD result, const char* context) {
    if (result != ERROR_SUCCESS) {
        std::ostringstream message;
        message << context << " (0x" << std::hex << result << ")";
        throw std::runtime_error(message.str());
    }
}

struct Rule {
    int family;
    std::string address;
    unsigned prefix;
    UINT8 protocol;
    UINT16 port;
    std::string app;
};

struct Policy {
    bool active = false;
    UINT32 ipv4 = 0, ipv6 = 0;
    std::vector<Rule> peers;
    std::string payload;
};

unsigned number(const std::string& data, unsigned max) {
    size_t end = 0;
    unsigned long value = std::stoul(data, &end);
    if (end != data.size() || value > max) throw std::runtime_error("Invalid number");
    return static_cast<unsigned>(value);
}

Policy readPolicy() {
    Policy policy;
    std::string line;
    if (!std::getline(std::cin, line)) return policy;
    if (line != "active") throw std::runtime_error("Invalid policy header");
    policy.active = true;
    policy.payload = "active\n";
    while (std::getline(std::cin, line)) {
        policy.payload += line + "\n";
        std::vector<std::string> fields;
        size_t from = 0;
        for (size_t tab = line.find('\t'); tab != std::string::npos; tab = line.find('\t', from)) {
            fields.push_back(line.substr(from, tab - from));
            from = tab + 1;
        }
        fields.push_back(line.substr(from));
        if (fields[0] == "interface" && fields.size() == 3 && (fields[1] == "4" || fields[1] == "6")) {
            (fields[1] == "4" ? policy.ipv4 : policy.ipv6) = number(fields[2], UINT32_MAX);
        } else if ((fields[0] == "lan" && fields.size() == 2) || (fields[0] == "peer" && fields.size() == 5)) {
            const auto& cidr = fields[1];
            auto slash = cidr.find('/');
            if (slash == std::string::npos) throw std::runtime_error("Invalid CIDR");
            int family = cidr.find(':') == std::string::npos ? AF_INET : AF_INET6;
            auto prefix = number(cidr.substr(slash + 1), family == AF_INET ? 32 : 128);
            Rule rule = {family, cidr.substr(0, slash), prefix, 0, 0, ""};
            if (fields.size() == 5) {
                if (fields[2] != "tcp" && fields[2] != "udp") throw std::runtime_error("Invalid protocol");
                rule.protocol = fields[2] == "tcp" ? IPPROTO_TCP : IPPROTO_UDP;
                rule.port = static_cast<UINT16>(number(fields[3], UINT16_MAX));
                rule.app = fields[4];
            }
            policy.peers.push_back(rule);
        } else {
            throw std::runtime_error("Invalid policy row");
        }
    }
    return policy;
}

struct Engine {
    HANDLE handle = nullptr;
    bool transaction = false;
    Engine() { check(FwpmEngineOpen0(nullptr, RPC_C_AUTHN_WINNT, nullptr, nullptr, &handle), "FwpmEngineOpen"); }
    ~Engine() {
        if (transaction) FwpmTransactionAbort0(handle);
        FwpmEngineClose0(handle);
    }
    void begin() {
        check(FwpmTransactionBegin0(handle, 0), "FwpmTransactionBegin");
        transaction = true;
    }
    void commit() {
        check(FwpmTransactionCommit0(handle), "FwpmTransactionCommit");
        transaction = false;
    }
    void ensureSublayer() const {
        FWPM_PROVIDER0 provider{};
        provider.providerKey = providerKey;
        provider.displayData.name = name;
        provider.flags = FWPM_PROVIDER_FLAG_PERSISTENT;
        auto result = FwpmProviderAdd0(handle, &provider, nullptr);
        if (result != FWP_E_ALREADY_EXISTS) check(result, "FwpmProviderAdd");
        FWPM_SUBLAYER0 layer{};
        layer.subLayerKey = layerKey;
        layer.displayData.name = name;
        layer.flags = FWPM_SUBLAYER_FLAG_PERSISTENT;
        layer.providerKey = &providerKey;
        layer.weight = 0xfff0;
        result = FwpmSubLayerAdd0(handle, &layer, nullptr);
        if (result != FWP_E_ALREADY_EXISTS) check(result, "FwpmSubLayerAdd");
    }
    size_t enumerate(bool remove, const std::string& payload) const {
        size_t count = 0;
        for (const GUID* layer : {
            &FWPM_LAYER_OUTBOUND_IPPACKET_V4, &FWPM_LAYER_OUTBOUND_IPPACKET_V6,
            &FWPM_LAYER_OUTBOUND_TRANSPORT_V4, &FWPM_LAYER_OUTBOUND_TRANSPORT_V6,
            &FWPM_LAYER_ALE_AUTH_CONNECT_V4, &FWPM_LAYER_ALE_AUTH_CONNECT_V6,
            &FWPM_LAYER_IPFORWARD_V4, &FWPM_LAYER_IPFORWARD_V6
        }) count += enumerateLayer(*layer, remove, payload);
        return count;
    }
    size_t enumerateLayer(const GUID& layer, bool remove, const std::string& payload) const {
        FWPM_FILTER_ENUM_TEMPLATE0 criteria{};
        criteria.providerKey = &providerKey;
        criteria.layerKey = layer;
        criteria.actionMask = 0xffffffff;
        criteria.flags = FWP_FILTER_ENUM_FLAG_INCLUDE_DISABLED;
        HANDLE iterator = nullptr;
        check(FwpmFilterCreateEnumHandle0(handle, &criteria, &iterator), "FwpmFilterCreateEnumHandle");
        struct Enumeration {
            HANDLE engine, iterator;
            FWPM_FILTER0** rows = nullptr;
            ~Enumeration() {
                if (rows) FwpmFreeMemory0(reinterpret_cast<void**>(&rows));
                FwpmFilterDestroyEnumHandle0(engine, iterator);
            }
        } enumeration{handle, iterator};
        UINT32 count = 0;
        check(FwpmFilterEnum0(handle, iterator, 4096, &enumeration.rows, &count), "FwpmFilterEnum");
        if (count >= 4096) throw std::runtime_error("Too many filters");
        for (UINT32 i = 0; i < count; i++) {
            auto& rule = *enumeration.rows[i];
            if (remove) {
                check(FwpmFilterDeleteByKey0(handle, &rule.filterKey), "FwpmFilterDeleteByKey");
            } else if ((rule.flags & FWPM_FILTER_FLAG_DISABLED) || rule.providerData.size != payload.size() ||
                       !std::equal(payload.begin(), payload.end(), reinterpret_cast<const char*>(rule.providerData.data))) {
                throw std::runtime_error("WFP filter disabled or changed");
            }
        }
        return count;
    }
};

FWPM_FILTER_CONDITION0 condition(const GUID& key, FWP_DATA_TYPE type, FWP_MATCH_TYPE match = FWP_MATCH_EQUAL) {
    FWPM_FILTER_CONDITION0 result{};
    result.fieldKey = key;
    result.matchType = match;
    result.conditionValue.type = type;
    return result;
}

enum class Layer { packet, transport, app, forward };

size_t rulesFor(const Engine& engine, const Policy& policy, int family, Layer kind, bool apply) {
    bool v4 = family == AF_INET;
    GUID layer = v4 ? FWPM_LAYER_OUTBOUND_IPPACKET_V4 : FWPM_LAYER_OUTBOUND_IPPACKET_V6;
    if (kind == Layer::transport) layer = v4 ? FWPM_LAYER_OUTBOUND_TRANSPORT_V4 : FWPM_LAYER_OUTBOUND_TRANSPORT_V6;
    if (kind == Layer::app) layer = v4 ? FWPM_LAYER_ALE_AUTH_CONNECT_V4 : FWPM_LAYER_ALE_AUTH_CONNECT_V6;
    if (kind == Layer::forward) layer = v4 ? FWPM_LAYER_IPFORWARD_V4 : FWPM_LAYER_IPFORWARD_V6;
    size_t count = 0;
    auto add = [&](bool permit, std::vector<FWPM_FILTER_CONDITION0> fields) {
        ++count;
        if (!apply) return;
        FWPM_FILTER0 rule{};
        rule.displayData.name = name;
        rule.layerKey = layer;
        rule.subLayerKey = layerKey;
        rule.providerKey = &providerKey;
        rule.providerData.size = static_cast<UINT32>(policy.payload.size());
        rule.providerData.data = reinterpret_cast<UINT8*>(const_cast<char*>(policy.payload.data()));
        rule.flags = FWPM_FILTER_FLAG_PERSISTENT;
        rule.weight.type = FWP_UINT8;
        rule.weight.uint8 = permit ? 13 : 1;
        rule.action.type = permit ? FWP_ACTION_PERMIT : FWP_ACTION_BLOCK;
        rule.numFilterConditions = static_cast<UINT32>(fields.size());
        rule.filterCondition = fields.data();
        check(FwpmFilterAdd0(engine.handle, &rule, nullptr, nullptr), "FwpmFilterAdd");
    };
    add(false, {});
    // Do not let a VPN exception turn this machine into a router.
    if (kind == Layer::forward) return count;
    auto loopback = condition(FWPM_CONDITION_FLAGS, FWP_UINT32, FWP_MATCH_FLAGS_ALL_SET);
    loopback.conditionValue.uint32 = FWP_CONDITION_FLAG_IS_LOOPBACK;
    add(true, {loopback});
    UINT32 index = v4 ? policy.ipv4 : policy.ipv6;
    if (index) {
        auto iface = condition(kind == Layer::app ? FWPM_CONDITION_NEXTHOP_INTERFACE_INDEX : FWPM_CONDITION_INTERFACE_INDEX, FWP_UINT32);
        iface.conditionValue.uint32 = index;
        add(true, {iface});
    }
    for (const auto& peer : policy.peers) {
        if (peer.family != family) continue;
        FWP_V4_ADDR_AND_MASK address4{};
        FWP_V6_ADDR_AND_MASK address6{};
        auto address = condition(FWPM_CONDITION_IP_REMOTE_ADDRESS, v4 ? FWP_V4_ADDR_MASK : FWP_V6_ADDR_MASK);
        if (v4) {
            IN_ADDR ip{};
            if (InetPtonA(family, peer.address.c_str(), &ip) != 1 || !peer.prefix) throw std::runtime_error("Invalid IPv4");
            address4.addr = ntohl(ip.S_un.S_addr);
            address4.mask = 0xffffffffu << (32 - peer.prefix);
            address.conditionValue.v4AddrMask = &address4;
        } else {
            if (InetPtonA(family, peer.address.c_str(), address6.addr) != 1 || !peer.prefix) throw std::runtime_error("Invalid IPv6");
            address6.prefixLength = static_cast<UINT8>(peer.prefix);
            address.conditionValue.v6AddrMask = &address6;
        }
        std::vector<FWPM_FILTER_CONDITION0> fields{address};
        if (peer.port && kind != Layer::packet) {
            auto proto = condition(FWPM_CONDITION_IP_PROTOCOL, FWP_UINT8);
            proto.conditionValue.uint8 = peer.protocol;
            auto port = condition(FWPM_CONDITION_IP_REMOTE_PORT, FWP_UINT16);
            port.conditionValue.uint16 = peer.port;
            fields.push_back(proto);
            fields.push_back(port);
        }
        FWP_BYTE_BLOB* appId = nullptr;
        if (kind == Layer::app && !peer.app.empty() && apply) {
            int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, peer.app.data(), static_cast<int>(peer.app.size()), nullptr, 0);
            if (!length) throw std::runtime_error("Invalid EXE path encoding");
            std::wstring path(length, L'\0');
            MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, peer.app.data(), static_cast<int>(peer.app.size()), path.data(), length);
            check(FwpmGetAppIdFromFileName0(path.c_str(), &appId), "FwpmGetAppIdFromFileName");
            auto app = condition(FWPM_CONDITION_ALE_APP_ID, FWP_BYTE_BLOB_TYPE);
            app.conditionValue.byteBlob = appId;
            fields.push_back(app);
        }
        try { add(true, fields); } catch (...) {
            if (appId) FwpmFreeMemory0(reinterpret_cast<void**>(&appId));
            throw;
        }
        if (appId) FwpmFreeMemory0(reinterpret_cast<void**>(&appId));
    }
    return count;
}
}

int main(int argc, char** argv) {
    try {
        std::string command = argc == 2 ? argv[1] : "";
        if (command != "apply" && command != "verify" && command != "remove")
            throw std::runtime_error("Expected apply, verify or remove");
        Policy policy = command == "remove" ? Policy{} : readPolicy();
        Engine engine;
        bool apply = command == "apply";
        if (command != "verify") {
            engine.begin();
            engine.enumerate(true, "");
        }
        if (command == "remove") {
            auto status = FwpmSubLayerDeleteByKey0(engine.handle, &layerKey);
            if (status != FWP_E_SUBLAYER_NOT_FOUND) check(status, "FwpmSubLayerDelete");
            status = FwpmProviderDeleteByKey0(engine.handle, &providerKey);
            if (status != FWP_E_PROVIDER_NOT_FOUND) check(status, "FwpmProviderDelete");
        }
        size_t expected = 0;
        if (policy.active) {
            if (apply) engine.ensureSublayer();
            bool appRules = std::any_of(policy.peers.begin(), policy.peers.end(), [](const Rule& rule) { return !rule.app.empty(); });
            for (int family : {AF_INET, AF_INET6}) {
                for (auto layer : {Layer::packet, Layer::transport, Layer::forward})
                    expected += rulesFor(engine, policy, family, layer, apply);
                if (appRules) expected += rulesFor(engine, policy, family, Layer::app, apply);
            }
        }
        if (command != "verify") engine.commit();
        else if (engine.enumerate(false, policy.payload) != expected)
            throw std::runtime_error("WFP filter count mismatch");
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << "\n";
        return 1;
    }
}
