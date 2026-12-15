#!/usr/bin/env python3
"""Builds NCG-Player.apk without the Android SDK.

The app is a NativeActivity (no Java code, so no DEX). Its small native library (ncgplayer.c, cross-compiled
with zig) puts a WebView on screen and opens the start page shipped in assets/. This script writes the binary
AndroidManifest.xml and resources.arsc itself, aligns the zip, and signs it with APK Signature Scheme v2.

Usage: python3 android/build_apk.py [--out NCG-Player.apk] [--version 1.0.0]
"""
import argparse, hashlib, io, os, struct, subprocess, sys, zlib, datetime
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PKG = 'lk.ncgexpress.player'
ABIS = {'arm64-v8a': 'aarch64-linux-android', 'armeabi-v7a': 'arm-linux-androideabi', 'x86_64': 'x86_64-linux-android', 'x86': 'x86-linux-android'}

# ---------------------------------------------------------------- binary XML (AXML)
ANDROID_NS = 'http://schemas.android.com/apk/res/android'
ATTR_IDS = {  # verified against androguard's public.json
    'theme': 0x01010000, 'label': 0x01010001, 'icon': 0x01010002, 'name': 0x01010003, 'hasCode': 0x0101000c,
    'exported': 0x01010010, 'launchMode': 0x0101001d, 'screenOrientation': 0x0101001e, 'configChanges': 0x0101001f,
    'value': 0x01010024, 'minSdkVersion': 0x0101020c, 'versionCode': 0x0101021b, 'versionName': 0x0101021c,
    'targetSdkVersion': 0x01010270, 'allowBackup': 0x01010280, 'required': 0x0101028e, 'hardwareAccelerated': 0x010102d3,
    'banner': 0x010103f2, 'extractNativeLibs': 0x010104ea, 'usesCleartextTraffic': 0x010104ec, 'resizeableActivity': 0x010104f6,
}
T_REF, T_STR, T_DEC, T_HEX, T_BOOL = 0x01, 0x03, 0x10, 0x11, 0x12


def string_pool(strings, utf8=False):
    offs, data = [], bytearray()
    for s in strings:
        offs.append(len(data))
        if utf8:
            b = s.encode('utf-8'); assert len(s) < 128 and len(b) < 128
            data += bytes([len(s), len(b)]) + b + b'\0'
        else:
            u = s.encode('utf-16-le'); data += struct.pack('<H', len(s)) + u + b'\0\0'
    while len(data) % 4: data += b'\0'
    hdr = 28
    strings_start = hdr + 4 * len(strings)
    body = b''.join(struct.pack('<I', o) for o in offs) + bytes(data)
    return struct.pack('<HHIIIIII', 0x0001, hdr, hdr + len(body), len(strings), 0, 0x100 if utf8 else 0, strings_start, 0) + body


def axml(root):
    """root = (tag, [(name, value, type)], children). Attribute names are android: attributes unless prefixed with '!'."""
    attr_names, other = [], []
    def walk(n):
        tag, attrs, kids = n
        for a in attrs:
            nm = a[0]
            if nm.startswith('!'):
                if nm[1:] not in other: other.append(nm[1:])
            elif nm not in attr_names: attr_names.append(nm)
        if tag not in other: other.append(tag)
        for k in kids: walk(k)
    walk(root)
    for a in root[1]:  # string values
        pass
    strings = list(attr_names) + ['android', ANDROID_NS] + [s for s in other if s not in attr_names]
    def idx(s):
        if s not in strings: strings.append(s)
        return strings.index(s)
    # collect string values first so the pool is complete
    def collect(n):
        for nm, v, t in n[1]:
            if t == T_STR: idx(v)
        for k in n[2]: collect(k)
    collect(root)
    resmap = struct.pack('<HHI', 0x0180, 8, 8 + 4 * len(attr_names)) + b''.join(struct.pack('<I', ATTR_IDS[a]) for a in attr_names)
    nodes = bytearray(); line = [1]
    NONE = 0xFFFFFFFF
    def node(t, body):
        nodes.extend(struct.pack('<HHIII', t, 16, 16 + len(body), line[0], NONE) + body); line[0] += 1
    ns_body = struct.pack('<II', idx('android'), idx(ANDROID_NS))
    node(0x0100, ns_body)
    def emit(n):
        tag, attrs, kids = n
        rows = []
        for nm, v, t in attrs:
            if nm.startswith('!'): ns, name_i, rid = NONE, idx(nm[1:]), 1 << 40
            else: ns, name_i, rid = idx(ANDROID_NS), idx(nm), ATTR_IDS[nm]
            if t == T_STR: raw, data = idx(v), idx(v)
            elif t == T_BOOL: raw, data = NONE, 0xFFFFFFFF if v else 0
            else: raw, data = NONE, v & 0xFFFFFFFF
            rows.append((rid, struct.pack('<IIIHBBI', ns, name_i, raw, 8, 0, t, data)))
        rows.sort(key=lambda r: r[0])  # framework expects attributes ordered by resource id
        body = struct.pack('<IIHHHHHH', NONE, idx(tag), 20, 20, len(rows), 0, 0, 0) + b''.join(r[1] for r in rows)
        node(0x0102, body)
        for k in kids: emit(k)
        node(0x0103, struct.pack('<II', NONE, idx(tag)))
    emit(root)
    node(0x0101, ns_body)
    pool = string_pool(strings)
    body = pool + resmap + bytes(nodes)
    return struct.pack('<HHI', 0x0003, 8, 8 + len(body)) + body


def manifest(version, code):
    S, D, H, B, R = T_STR, T_DEC, T_HEX, T_BOOL, T_REF
    filt = lambda *cats: ('intent-filter', [], [('action', [('name', 'android.intent.action.MAIN', S)], [])] +
                          [('category', [('name', 'android.intent.category.' + c, S)], []) for c in cats])
    perm = lambda p: ('uses-permission', [('name', 'android.permission.' + p, S)], [])
    feat = lambda f: ('uses-feature', [('name', f, S), ('required', False, B)], [])
    activity = ('activity', [
        ('name', 'android.app.NativeActivity', S), ('label', 'NCG Player', S), ('exported', True, B), ('launchMode', 2, D),
        ('screenOrientation', 6, D), ('configChanges', 0x40003FF8, H), ('resizeableActivity', True, B)], [
        ('meta-data', [('name', 'android.app.lib_name', S), ('value', 'ncgplayer', S)], []),
        filt('LAUNCHER', 'LEANBACK_LAUNCHER'),
        filt('HOME', 'DEFAULT')])
    app = ('application', [
        ('label', 'NCG Player', S), ('icon', 0x7f010000, R), ('banner', 0x7f010001, R), ('theme', 0x0103000a, R),
        ('hasCode', False, B), ('allowBackup', False, B), ('usesCleartextTraffic', True, B), ('extractNativeLibs', True, B),
        ('hardwareAccelerated', True, B)], [activity])
    return axml(('manifest', [('versionCode', code, D), ('versionName', version, S), ('!package', PKG, S)], [
        ('uses-sdk', [('minSdkVersion', 24, D), ('targetSdkVersion', 34, D)], []),
        perm('INTERNET'), perm('ACCESS_NETWORK_STATE'), perm('WAKE_LOCK'),
        feat('android.hardware.touchscreen'), feat('android.software.leanback'), app]))

# ---------------------------------------------------------------- resources.arsc: drawable/icon and drawable/banner
def arsc(files):
    gpool = string_pool(files)
    tpool = string_pool(['drawable'])
    kpool = string_pool(['icon', 'banner'])
    n = len(files)
    spec = struct.pack('<HHIBBHI', 0x0202, 16, 16 + 4 * n, 1, 0, 0, n) + b'\0' * 4 * n
    config = struct.pack('<I', 64) + b'\0' * 60
    thdr = 20 + len(config)
    entries = b''.join(struct.pack('<HHI', 8, 0, i) + struct.pack('<HBBI', 8, 0, T_STR, i) for i in range(n))
    offsets = b''.join(struct.pack('<I', i * 16) for i in range(n))
    tchunk = struct.pack('<HHIBBHII', 0x0201, thdr, thdr + len(offsets) + len(entries), 1, 0, 0, n, thdr + len(offsets)) + config + offsets + entries
    name = PKG.encode('utf-16-le').ljust(256, b'\0')
    phdr = 288
    type_off = phdr; key_off = phdr + len(tpool)
    pbody = tpool + kpool + spec + tchunk
    pkg = struct.pack('<HHII', 0x0200, phdr, phdr + len(pbody), 0x7f) + name + struct.pack('<IIIII', type_off, 1, key_off, 2, 0) + pbody
    body = gpool + pkg
    return struct.pack('<HHII', 0x0002, 12, 12 + len(body), 1) + body

# ---------------------------------------------------------------- zip with alignment
def dos_time():
    d = datetime.datetime(2026, 12, 15, 0, 0, 0)
    return ((d.hour << 11) | (d.minute << 5) | (d.second // 2)), (((d.year - 1980) << 9) | (d.month << 5) | d.day)


def build_zip(entries):
    """entries: list of (name, data, compress, align)"""
    out = bytearray(); central = bytearray(); t, dte = dos_time()
    for name, data, compress, align in entries:
        nb = name.encode(); crc = zlib.crc32(data) & 0xFFFFFFFF
        if compress:
            c = zlib.compressobj(9, zlib.DEFLATED, -15); comp = c.compress(data) + c.flush(); method = 8
        else: comp, method = data, 0
        off = len(out)
        extra = b''
        if align and not compress:
            pad = (align - (off + 30 + len(nb)) % align) % align
            extra = b'\0' * pad
        out += struct.pack('<IHHHHHIIIHH', 0x04034b50, 20, 0, method, t, dte, crc, len(comp), len(data), len(nb), len(extra)) + nb + extra + comp
        central += struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 20, 20, 0, method, t, dte, crc, len(comp), len(data), len(nb), 0, 0, 0, 0, 0, off) + nb
    cd_off = len(out)
    eocd = struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, len(entries), len(entries), len(central), cd_off, 0)
    return bytes(out), bytes(central), eocd

# ---------------------------------------------------------------- APK Signature Scheme v2
def lp(b): return struct.pack('<I', len(b)) + b


def chunk_digest(sections):
    chunks = []
    for s in sections:
        for i in range(0, len(s), 1 << 20):
            c = s[i:i + (1 << 20)]
            chunks.append(hashlib.sha256(b'\xa5' + struct.pack('<I', len(c)) + c).digest())
    return hashlib.sha256(b'\x5a' + struct.pack('<I', len(chunks)) + b''.join(chunks)).digest()


def sign_v2(entries_bytes, central, eocd, key, cert_der):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    # During digesting, EOCD's central-directory offset points at where the signing block will start.
    digest = chunk_digest([entries_bytes, central, eocd])
    ALG = 0x0103  # RSASSA-PKCS1-v1_5 with SHA2-256
    signed_data = lp(lp(struct.pack('<I', ALG) + lp(digest))) + lp(lp(cert_der)) + lp(b'')
    sig = key.sign(signed_data, padding.PKCS1v15(), hashes.SHA256())
    pub = key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    signer = lp(signed_data) + lp(lp(struct.pack('<I', ALG) + lp(sig))) + lp(pub)
    value = lp(lp(signer))
    pair = struct.pack('<QI', 4 + len(value), 0x7109871a) + value
    size = len(pair) + 8 + 16
    block = struct.pack('<Q', size) + pair + struct.pack('<Q', size) + b'APK Sig Block 42'
    new_cd_off = len(entries_bytes) + len(block)
    eocd2 = eocd[:16] + struct.pack('<I', new_cd_off) + eocd[20:]
    return entries_bytes + block + central + eocd2


def load_key():
    from cryptography import x509
    from cryptography.x509.oid import NameOID
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    kp, cp = os.path.join(HERE, 'signing', 'key.pem'), os.path.join(HERE, 'signing', 'cert.pem')
    if not os.path.exists(kp):  # one key for all builds, so updates install over the old app
        os.makedirs(os.path.dirname(kp), exist_ok=True)
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'NCG Express Player'), x509.NameAttribute(NameOID.ORGANIZATION_NAME, 'COREFRAME')])
        now = datetime.datetime(2026, 12, 1, tzinfo=datetime.timezone.utc)
        cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(now).not_valid_after(now + datetime.timedelta(days=365 * 30)).sign(key, hashes.SHA256()))
        open(kp, 'wb').write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        open(cp, 'wb').write(cert.public_bytes(serialization.Encoding.PEM))
    key = serialization.load_pem_private_key(open(kp, 'rb').read(), None)
    cert = x509.load_pem_x509_certificate(open(cp, 'rb').read())
    return key, cert.public_bytes(serialization.Encoding.DER)

# ---------------------------------------------------------------- build
def compile_libs():
    jdk = '/usr/lib/jvm/java-21-openjdk-amd64/include'
    libs = {}
    for abi, target in ABIS.items():
        out = os.path.join(HERE, 'build', 'lib', abi, 'libncgplayer.so'); os.makedirs(os.path.dirname(out), exist_ok=True)
        subprocess.run([sys.executable, '-m', 'ziglang', 'cc', '-target', target, '-shared', '-fPIC', '-nostdlib', '-ffreestanding', '-fno-stack-protector',
                        '-fno-builtin', '-Os', '-s', '-I', os.path.join(HERE, 'stub'), '-I', jdk, '-I', os.path.join(jdk, 'linux'),
                        '-Wl,-soname,libncgplayer.so', '-Wl,-z,max-page-size=16384', '-Wl,--hash-style=both', '-o', out, os.path.join(HERE, 'ncgplayer.c')], check=True)
        libs[abi] = open(out, 'rb').read()
    return libs


def images():
    icon = Image.open(os.path.join(ROOT, 'public/assets/icon.png')).convert('RGBA').resize((192, 192), Image.LANCZOS)
    logo = Image.open(os.path.join(ROOT, 'public/assets/logo.png')).convert('RGBA')
    banner = Image.new('RGBA', (320, 180), (11, 18, 34, 255))
    lw = 250; lg = logo.resize((lw, int(logo.height * lw / logo.width)), Image.LANCZOS)
    banner.alpha_composite(lg, ((320 - lw) // 2, (180 - lg.height) // 2 - 6))
    for x in range(110, 210): banner.putpixel((x, 150), (255, 170, 0, 255)); banner.putpixel((x, 151), (255, 170, 0, 255))
    def png(im): b = io.BytesIO(); im.save(b, 'PNG', optimize=True); return b.getvalue()
    return png(icon), png(banner)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--out', default=os.path.join(ROOT, 'dist', 'NCG-Player.apk')); ap.add_argument('--version', default='1.0.0')
    a = ap.parse_args()
    code = int(''.join(f'{int(x):02d}' for x in a.version.split('.')))
    libs = compile_libs(); icon, banner = images()
    entries = [('AndroidManifest.xml', manifest(a.version, code), True, 0),
               ('resources.arsc', arsc(['res/drawable/icon.png', 'res/drawable/banner.png']), False, 4),
               ('res/drawable/icon.png', icon, False, 4), ('res/drawable/banner.png', banner, False, 4)]
    app_dir = os.path.join(ROOT, 'public', 'app')
    for dp, _, fs in os.walk(app_dir):
        for f in sorted(fs):
            p = os.path.join(dp, f); rel = os.path.relpath(p, app_dir).replace(os.sep, '/')
            entries.append(('assets/' + rel, open(p, 'rb').read(), not f.endswith(('.png', '.woff2')), 4))
    for abi, data in libs.items(): entries.append((f'lib/{abi}/libncgplayer.so', data, True, 0))
    body, central, eocd = build_zip(entries)
    key, cert = load_key()
    apk = sign_v2(body, central, eocd, key, cert)
    os.makedirs(os.path.dirname(a.out), exist_ok=True); open(a.out, 'wb').write(apk)
    print(f'{a.out}  {len(apk) / 1024:.0f} KB  version {a.version} ({code})')


if __name__ == '__main__':
    main()
