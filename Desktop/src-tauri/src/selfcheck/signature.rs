//! 模块文件的数字签名（Authenticode）校验，只用于判定白名单目录之外的模块。
//!
//! 输入法、鼠标手势、录屏悬浮窗、安全软件都会按系统机制把自己的 DLL 载入每个带窗口的进程，
//! 它们装在各自的目录里，只看路径会把用着这些软件的正常玩家全部判成被注入。
//! 签名有效说明文件出自一个经证书机构核过身份的发布者、且没有被改过，这足以把它们与
//! 临时编译出来的注入 DLL 区分开；它不说明模块无害，所以结论只用来降档，不当作「干净」。
//!
//! 绑定取自官方的 `windows-sys`：`WINTRUST_DATA` 字段多、尾部随系统版本追加过成员，
//! 手抄布局抄错了不会报错，只会把结论变成随机值。

use windows_sys::Win32::Foundation::{CERT_E_CHAINING, CERT_E_UNTRUSTEDROOT, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::WinTrust::{
    WinVerifyTrust, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0,
    WINTRUST_FILE_INFO, WTD_CACHE_ONLY_URL_RETRIEVAL, WTD_CHOICE_FILE, WTD_DISABLE_MD2_MD4,
    WTD_REVOCATION_CHECK_NONE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY,
    WTD_UI_NONE,
};

/// 文件内嵌的签名是否有效，且证书链通到本机信任的根。
///
/// 先只用本机缓存验：自检排在建连的关键路径上，不能为它等网络。只有证书链在本机拼不完整时
/// 才放开联网再验一次——Windows 的根证书按需下载，没下载过的机器上合法签名也会落在这一档，
/// 下载过一次之后就走缓存。不查吊销：那每次都要联网，查不到时又会把正常软件判成无签名。
pub fn is_signed(path: &str) -> bool {
    let Some(wide_path) = crate::winapi::wide(path) else {
        return false;
    };
    match verify(&wide_path, WTD_CACHE_ONLY_URL_RETRIEVAL) {
        0 => true,
        CERT_E_UNTRUSTEDROOT | CERT_E_CHAINING => verify(&wide_path, 0) == 0,
        _ => false,
    }
}

/// 调一次 `WinVerifyTrust` 并释放它的状态数据，返回系统给的结果码（0 为有效）。
/// `wide_path` 必须以 0 结尾。
fn verify(wide_path: &[u16], retrieval_flags: u32) -> i32 {
    let mut file = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: wide_path.as_ptr(),
        ..Default::default()
    };
    let mut data = WINTRUST_DATA {
        cbStruct: std::mem::size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 { pFile: &mut file },
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_REVOCATION_CHECK_NONE | WTD_DISABLE_MD2_MD4 | retrieval_flags,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // 窗口句柄给 INVALID_HANDLE_VALUE：按文档表示没有可交互的用户，任何情况下都不弹界面
    // SAFETY：`action`、`data`、`file` 与路径缓冲区在两次调用期间都存活，结构体大小字段已填，
    // 第二次调用只释放第一次在 `hWVTStateData` 里留下的状态
    unsafe {
        let status = WinVerifyTrust(
            INVALID_HANDLE_VALUE,
            &mut action,
            (&mut data as *mut WINTRUST_DATA).cast(),
        );
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(
            INVALID_HANDLE_VALUE,
            &mut action,
            (&mut data as *mut WINTRUST_DATA).cast(),
        );
        status
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TempDir;
    use std::path::{Path, PathBuf};

    /// 本机必有、且签名内嵌在文件里的微软程序（多数系统文件的签名在编录里，不能拿来当样本）
    fn signed_sample() -> PathBuf {
        let root = std::env::var("SystemRoot").expect("SystemRoot 必须存在");
        Path::new(&root).join("explorer.exe")
    }

    fn check(path: &Path) -> bool {
        is_signed(path.to_str().expect("测试路径应是合法 UTF-8"))
    }

    #[test]
    fn embedded_signature_is_accepted() {
        assert!(check(&signed_sample()));
    }

    /// 改掉正文里的一个字节，签名块原样还在：必须判无效，否则「带着签名」就能混过去
    #[test]
    fn tampered_file_is_rejected() {
        let dir = TempDir::new("signature-tampered");
        let mut bytes = std::fs::read(signed_sample()).expect("样本应能读取");
        let middle = bytes.len() / 2;
        bytes[middle] ^= 0xff;
        let path = dir.path().join("tampered.dll");
        std::fs::write(&path, bytes).expect("应能写入临时目录");
        assert!(!check(&path));
    }

    /// 测试程序自己就是刚编译出来、没有签名的可执行文件，与自制注入 DLL 同一种情形
    #[test]
    fn unsigned_file_is_rejected() {
        assert!(!check(
            &std::env::current_exe().expect("应能取到测试程序路径")
        ));
    }

    #[test]
    fn missing_file_and_invalid_path_are_rejected() {
        assert!(!is_signed(r"C:\not-exist\missing.dll"));
        assert!(!is_signed("a\0b"));
        assert!(!is_signed(""));
    }
}
