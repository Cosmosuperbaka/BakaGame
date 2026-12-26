//! Windows 进程启动时的装载策略，不参与玩家身份或通道判定。

use std::io;
use std::mem::size_of;
use windows_sys::Win32::System::LibraryLoader::{
    SetDefaultDllDirectories, LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
};
use windows_sys::Win32::System::SystemServices::PROCESS_MITIGATION_IMAGE_LOAD_POLICY;
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetProcessMitigationPolicy, ProcessImageLoadPolicy,
    SetProcessMitigationPolicy,
};

// SDK 的 PROCESS_MITIGATION_IMAGE_LOAD_POLICY 位域顺序。
const NO_REMOTE_IMAGES: u32 = 1 << 0;
const NO_LOW_LABEL_IMAGES: u32 = 1 << 1;
const PREFER_SYSTEM32: u32 = 1 << 2;
const IMAGE_FLAGS: u32 = NO_REMOTE_IMAGES | NO_LOW_LABEL_IMAGES | PREFER_SYSTEM32;

const RUNTIME_OVERRIDES: [&str; 3] = [
    "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
    "WEBVIEW2_CHANNEL_SEARCH_KIND",
    "WEBVIEW2_RELEASE_CHANNELS",
];

fn image_policy() -> io::Result<PROCESS_MITIGATION_IMAGE_LOAD_POLICY> {
    let mut policy = PROCESS_MITIGATION_IMAGE_LOAD_POLICY::default();
    // SAFETY：当前进程的伪句柄无需释放，输出缓冲区与策略种类、大小一致。
    let ok = unsafe {
        GetProcessMitigationPolicy(
            GetCurrentProcess(),
            ProcessImageLoadPolicy,
            (&raw mut policy).cast(),
            size_of::<PROCESS_MITIGATION_IMAGE_LOAD_POLICY>(),
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(policy)
}

fn restrict_images() -> io::Result<()> {
    let mut policy = image_policy()?;
    // SAFETY：修改同一个已初始化的 DWORD 位域，只加限制，保留系统与管理员原有的设置。
    let ok = unsafe {
        policy.Anonymous.Flags |= IMAGE_FLAGS;
        SetProcessMitigationPolicy(
            ProcessImageLoadPolicy,
            (&raw const policy).cast(),
            size_of::<PROCESS_MITIGATION_IMAGE_LOAD_POLICY>(),
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// 在框架探测 WebView2 之前设置。各项相互独立，系统不支持时仍可正常开窗。
pub fn apply(release: bool) {
    // SAFETY：只设置当前进程的默认查找范围，保留应用目录、系统目录和显式登记目录。
    if unsafe { SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_DEFAULT_DIRS) } == 0 {
        eprintln!("无法收窄 DLL 搜索路径：{}", io::Error::last_os_error());
    }
    if let Err(err) = restrict_images() {
        eprintln!("无法设置进程映像加载策略：{err}");
    }
    if release {
        // 已安装的运行时由 WebView2 自行发现。保留用户数据目录、系统策略与开发构建选项。
        for key in RUNTIME_OVERRIDES {
            std::env::remove_var(key);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_only_hardens_the_current_process() {
        // 默认目录策略不可撤销，在独立进程内调用，避免影响并发测试和开发机。
        const CHILD: &str = "BAKAGAME_LOAD_POLICY_TEST_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let mut child = std::process::Command::new(std::env::current_exe().unwrap());
            child.args([
                "--exact",
                "load_policy::tests::startup_only_hardens_the_current_process",
            ]);
            child
                .env(CHILD, "1")
                .env("WEBVIEW2_USER_DATA_FOLDER", "keep-profile");
            for key in RUNTIME_OVERRIDES {
                child.env(key, "test-override");
            }
            assert!(child.status().unwrap().success());
            return;
        }

        // SAFETY：读取 SDK 定义的同一 DWORD 位域。
        let before = unsafe { image_policy().unwrap().Anonymous.Flags };
        apply(false);
        for key in RUNTIME_OVERRIDES {
            assert_eq!(std::env::var(key).unwrap(), "test-override");
        }
        apply(true);
        for key in RUNTIME_OVERRIDES {
            assert!(std::env::var_os(key).is_none(), "{key}");
        }
        assert_eq!(
            std::env::var("WEBVIEW2_USER_DATA_FOLDER").unwrap(),
            "keep-profile"
        );
        // SAFETY：同上，系统返回的结构体已初始化。
        let after = unsafe { image_policy().unwrap().Anonymous.Flags };
        assert_eq!(after & (before | IMAGE_FLAGS), before | IMAGE_FLAGS);
    }
}
