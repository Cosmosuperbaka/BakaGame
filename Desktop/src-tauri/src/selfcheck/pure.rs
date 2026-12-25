//! 自检里与 Win32 无关的纯判定逻辑：路径归一化、模块白名单的前缀判定与前缀构造、
//! 两份模块基址列表的比对。
//!
//! 单独放在不带平台 `cfg` 的模块里，是为了能在任何平台、不带真实进程地直接单测这些判定；
//! 调用它们的 Win32 采样代码仍留在上一级，只负责取数据。

#![cfg_attr(not(target_os = "windows"), allow(dead_code))]

/// 白名单前缀的来源：由调用方从环境与进程信息里取出来，这里只做判定，不碰系统接口
#[derive(Default)]
pub struct PrefixSources {
    /// `SystemRoot`（取不到时的 `WINDIR`）
    pub system_root: Option<String>,
    /// 自身可执行文件所在目录
    pub self_dir: Option<String>,
    /// `ProgramFiles`、`ProgramFiles(x86)`、`ProgramW6432` 里设置了的那些值
    pub program_files: Vec<String>,
    /// `BAKA_MODULE_ALLOWLIST` 追加项的原文（分号分隔）
    pub extra_allowlist: Option<String>,
}

/// 模块路径是否落在白名单前缀之内（`prefixes` 须是 `build_prefixes` 的输出，已归一化）。
///
/// 按目录边界判，不是字符串前缀：路径要么就是前缀本身（追加项可以是单个文件），
/// 要么在前缀之后紧跟反斜杠。否则 `...\System32evil\` 这类与白名单目录只是前缀相同的
/// 兄弟目录也会被算进白名单。
pub fn path_allowed(raw_path: &str, prefixes: &[String]) -> bool {
    let path = normalize(raw_path);
    if path.is_empty() {
        return false;
    }
    prefixes.iter().any(|prefix| {
        path.strip_prefix(prefix.as_str())
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
    })
}

/// 白名单目录之外的模块的结论，带上用于本地诊断的那条路径
#[derive(Debug, PartialEq, Eq)]
pub enum OutsideModules<'a> {
    /// 全部模块都在白名单目录里
    None,
    /// 有白名单之外的模块，但每一个都带有效签名
    Signed(&'a str),
    /// 至少有一个白名单之外的模块没有有效签名
    Unsigned(&'a str),
}

/// 判定白名单目录之外的模块：结论按最坏的那个定，一个带签名的模块不能替旁边没签名的打掩护。
///
/// `is_signed` 由调用方给（真正的校验要读整个文件）：只对白名单之外的模块调用，遇到没签名的就停。
pub fn judge_outside_modules<'a>(
    paths: impl IntoIterator<Item = &'a str>,
    prefixes: &[String],
    mut is_signed: impl FnMut(&str) -> bool,
) -> OutsideModules<'a> {
    let mut verdict = OutsideModules::None;
    for path in paths {
        if path_allowed(path, prefixes) {
            continue;
        }
        if !is_signed(path) {
            return OutsideModules::Unsigned(path);
        }
        if verdict == OutsideModules::None {
            verdict = OutsideModules::Signed(path);
        }
    }
    verdict
}

/// 服务端对每个自检 id 的长度上限（按 UTF-16 码元数），超长会让整次请求被拒
const ID_MAX_LENGTH: usize = 64;

/// 自检 id 带上命中模块的文件名：`module_not_allowed:foo.dll`。服务端只按冒号前的部分判定，
/// 后缀进日志，用来看出是哪个软件的模块。
///
/// 只取文件名，不带目录：目录里会有系统用户名。取不到文件名时只报 id。
pub fn id_with_file_name(id: &str, path: &str) -> String {
    let name = path.rsplit(['\\', '/']).next().unwrap_or_default();
    if name.is_empty() {
        return id.to_string();
    }
    let mut out = format!("{id}:");
    let mut length = out.encode_utf16().count();
    for ch in name.chars() {
        length += ch.len_utf16();
        if length > ID_MAX_LENGTH {
            break;
        }
        out.push(ch);
    }
    out
}

/// 白名单前缀：系统目录、自身安装目录、WebView2 运行时目录，外加追加项
pub fn build_prefixes(sources: &PrefixSources) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let push = |out: &mut Vec<String>, value: Option<String>| {
        if let Some(dir) = value.map(|v| normalize(&v)) {
            if !dir.is_empty() {
                out.push(dir);
            }
        }
    };
    // 系统目录
    for leaf in ["System32", "SysWOW64", "WinSxS"] {
        push(
            &mut out,
            sources
                .system_root
                .as_ref()
                .map(|root| format!("{root}\\{leaf}")),
        );
    }
    // 自身安装目录（含同目录的 WebView2Loader.dll）
    push(&mut out, sources.self_dir.clone());
    // WebView2 运行时与 Edge（WebView2 的 dll 由运行时目录加载）
    for base in &sources.program_files {
        push(
            &mut out,
            Some(format!("{base}\\Microsoft\\EdgeWebView\\Application")),
        );
        push(
            &mut out,
            Some(format!("{base}\\Microsoft\\Edge\\Application")),
        );
        push(
            &mut out,
            Some(format!("{base}\\Common Files\\Microsoft Shared")),
        );
    }
    // 热修追加项：分号分隔的路径前缀，抬白名单不需要重新发版
    if let Some(extra) = &sources.extra_allowlist {
        for item in extra.split(';') {
            push(&mut out, Some(item.to_string()));
        }
    }
    out
}

/// `CreateToolhelp32Snapshot` 对模块快照的「可重试」错误码（`ERROR_BAD_LENGTH`）：
/// 进程启动期并发加载 DLL 时偶发，官方文档要求遇到它就重试直到成功
pub const ERROR_BAD_LENGTH: u32 = 24;

/// 带重试地取一次快照：`attempt` 失败并给出 `ERROR_BAD_LENGTH` 才重试（至多 `max_attempts` 次、
/// 每次间隔 `delay`），其它错误码当场放弃；用尽仍失败返回 `None`，调用方照旧按「无法枚举」
/// 硬失败上报——只有重试后仍失败才失败关闭。
pub fn retry_on_bad_length<T>(
    mut attempt: impl FnMut() -> Result<T, u32>,
    max_attempts: u32,
    delay: std::time::Duration,
) -> Option<T> {
    for tried in 1..=max_attempts {
        match attempt() {
            Ok(value) => return Some(value),
            Err(code) if code == ERROR_BAD_LENGTH && tried < max_attempts => {
                std::thread::sleep(delay);
            }
            Err(_) => return None,
        }
    }
    None
}

pub fn normalize(value: &str) -> String {
    let mut out = value.trim().to_ascii_lowercase();
    // 去掉 Win32 扩展路径前缀 \\?\，否则与 `SystemRoot` 拼出来的前缀对不上
    while let Some(rest) = out.strip_prefix("\\\\?\\") {
        out = rest.to_string();
    }
    while out.ends_with('\\') {
        out.pop();
    }
    out
}

pub fn sorted_bases(iter: impl Iterator<Item = usize>) -> Vec<usize> {
    let mut v: Vec<usize> = iter.collect();
    v.sort_unstable();
    v
}

pub fn first_difference(a: &[usize], b: &[usize]) -> String {
    for (index, (left, right)) in a.iter().zip(b.iter()).enumerate() {
        if left != right {
            return format!("#{index}: {left:#x} vs {right:#x}");
        }
    }
    format!("长度不同 {} vs {}", a.len(), b.len())
}

/// 父进程名（已转小写）是不是壳自己的更新安装程序。
///
/// 自动更新插件把下载好的安装包写成 `<应用名>-<版本>-installer.exe` 再运行，安装程序装完由它
/// 拉起新版壳，所以它是新版壳的父进程。与已知父进程表一样只按名字判（强度不高于现有口径），
/// 但把中间一段限定为版本号，别的叫 `bakagame-…` 的程序不算。
pub fn is_own_updater_installer(lower_name: &str) -> bool {
    lower_name
        .strip_prefix("bakagame-")
        .and_then(|rest| rest.strip_suffix("-installer.exe"))
        .is_some_and(|version| {
            !version.is_empty()
                && version.chars().all(|c| c.is_ascii_digit() || c == '.')
                && version.chars().next().is_some_and(|c| c.is_ascii_digit())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sources() -> PrefixSources {
        PrefixSources {
            system_root: Some("C:\\Windows".to_string()),
            self_dir: Some("C:\\Users\\me\\AppData\\Local\\BakaGame".to_string()),
            program_files: vec!["C:\\Program Files (x86)".to_string()],
            extra_allowlist: None,
        }
    }

    #[test]
    fn normalize_lowercases_and_strips_extended_prefix_and_trailing_slash() {
        assert_eq!(
            normalize("  C:\\Windows\\System32\\  "),
            "c:\\windows\\system32"
        );
        assert_eq!(
            normalize("\\\\?\\C:\\Windows\\SYSTEM32"),
            "c:\\windows\\system32"
        );
        assert_eq!(normalize("\\\\?\\\\\\?\\C:\\X"), "c:\\x");
        assert_eq!(normalize(""), "");
        assert_eq!(normalize("\\\\\\"), "");
    }

    #[test]
    fn modules_inside_whitelisted_directories_are_allowed() {
        let prefixes = build_prefixes(&sources());
        for path in [
            "C:\\Windows\\System32\\kernel32.dll",
            "c:\\WINDOWS\\syswow64\\ntdll.dll",
            "\\\\?\\C:\\Windows\\WinSxS\\x86_foo\\bar.dll",
            "C:\\Users\\me\\AppData\\Local\\BakaGame\\WebView2Loader.dll",
            "C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application\\1.0\\x.dll",
            "C:\\Program Files (x86)\\Common Files\\Microsoft Shared\\y.dll",
        ] {
            assert!(path_allowed(path, &prefixes), "{path}");
        }
    }

    #[test]
    fn modules_elsewhere_or_with_empty_path_are_rejected() {
        let prefixes = build_prefixes(&sources());
        for path in [
            "",
            "   ",
            "C:\\Temp\\evil.dll",
            "D:\\Windows\\System32\\x.dll",
            "C:\\Users\\me\\Downloads\\x.dll",
        ] {
            assert!(!path_allowed(path, &prefixes), "{path}");
        }
        assert!(!path_allowed("C:\\Windows\\System32\\x.dll", &[]));
    }

    /// 白名单按目录边界判：与白名单目录只是字符串前缀相同的兄弟目录不算在内
    #[test]
    fn sibling_directories_sharing_a_prefix_are_rejected() {
        let mut with_extra = sources();
        with_extra.extra_allowlist = Some(r"D:\Tools\Lib".to_string());
        let prefixes = build_prefixes(&with_extra);
        for path in [
            r"C:\Windows\System32evil\x.dll",
            r"C:\Windows\SysWOW64-x\x.dll",
            r"C:\Windows\WinSxSx\x.dll",
            r"C:\Users\me\AppData\Local\BakaGame-x\x.dll",
            r"C:\Users\me\AppData\Local\BakaGameEvil.dll",
            r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application2\x.dll",
            r"D:\Tools\Library\x.dll",
        ] {
            assert!(!path_allowed(path, &prefixes), "{path}");
        }
    }

    /// 边界判定不能把合法的嵌套路径、目录本身（追加项可以是单个文件路径）也挡掉
    #[test]
    fn directory_itself_and_nested_paths_stay_allowed() {
        let mut with_extra = sources();
        with_extra.extra_allowlist = Some(r"D:\Tools\one.dll;E:\".to_string());
        let prefixes = build_prefixes(&with_extra);
        assert!(path_allowed(r"C:\Windows\System32", &prefixes));
        assert!(path_allowed(
            r"c:\windows\system32\drivers\etc\x.dll",
            &prefixes
        ));
        assert!(path_allowed(r"D:\Tools\ONE.dll", &prefixes));
        assert!(
            path_allowed(r"E:\any\x.dll", &prefixes),
            "盘符根目录追加项应覆盖整盘"
        );
        assert!(!path_allowed(r"D:\Tools\one.dll.evil", &prefixes));
    }

    const SYSTEM: &str = r"C:\Windows\System32\kernel32.dll";
    const IME: &str = r"C:\Program Files\SomeIME\1.0\tsf-core.dll";
    const OVERLAY: &str = r"D:\Tools\Overlay\hook64.dll";
    const INJECTED: &str = r"C:\Users\me\Downloads\x.dll";

    /// 白名单里的模块不验签：每次自检都要跑，几十个系统模块逐个读文件太慢，也没有意义
    #[test]
    fn allowed_modules_are_never_sent_to_signature_check() {
        let prefixes = build_prefixes(&sources());
        let verdict = judge_outside_modules([SYSTEM], &prefixes, |path| {
            panic!("白名单内的模块不该验签：{path}")
        });
        assert_eq!(verdict, OutsideModules::None);
        assert_eq!(
            judge_outside_modules([], &prefixes, |_| false),
            OutsideModules::None
        );
    }

    #[test]
    fn signed_modules_outside_are_distinguished_from_unsigned_ones() {
        let prefixes = build_prefixes(&sources());
        assert_eq!(
            judge_outside_modules([SYSTEM, IME, OVERLAY], &prefixes, |_| true),
            OutsideModules::Signed(IME)
        );
        assert_eq!(
            judge_outside_modules([SYSTEM, INJECTED], &prefixes, |_| false),
            OutsideModules::Unsigned(INJECTED)
        );
    }

    /// 签名有效的模块排在前面或后面，都不能盖过没签名的那个；取不到路径的模块按没签名算
    #[test]
    fn one_unsigned_module_decides_regardless_of_order() {
        let prefixes = build_prefixes(&sources());
        let is_signed = |path: &str| path == IME;
        for paths in [[IME, INJECTED], [INJECTED, IME]] {
            assert_eq!(
                judge_outside_modules(paths, &prefixes, is_signed),
                OutsideModules::Unsigned(INJECTED)
            );
        }
        assert_eq!(
            judge_outside_modules([IME, ""], &prefixes, is_signed),
            OutsideModules::Unsigned("")
        );
    }

    /// 上报的只有文件名：目录里带着系统用户名，不能离开本机
    #[test]
    fn reported_id_carries_file_name_but_never_the_directory() {
        assert_eq!(
            id_with_file_name("module_not_allowed", INJECTED),
            "module_not_allowed:x.dll"
        );
        assert_eq!(
            id_with_file_name("module_not_allowed", "C:/Users/me/钩子.dll"),
            "module_not_allowed:钩子.dll"
        );
        assert_eq!(
            id_with_file_name("module_not_allowed", ""),
            "module_not_allowed"
        );
        assert_eq!(
            id_with_file_name("module_not_allowed", r"C:\Users\me\"),
            "module_not_allowed"
        );
    }

    /// 上限按 UTF-16 码元算：与服务端数法一致，占两个码元的字符也不会切坏或超长
    #[test]
    fn reported_id_is_cut_to_the_length_the_server_accepts() {
        let id = id_with_file_name("module_not_allowed", &format!("{}.dll", "a".repeat(200)));
        assert_eq!(id.encode_utf16().count(), ID_MAX_LENGTH);
        let id = id_with_file_name("module_not_allowed", &"😀".repeat(200));
        assert_eq!(id.encode_utf16().count(), ID_MAX_LENGTH - 1);
    }

    /// 可重试错误码遇到时重试直到成功；其它错误码当场放弃；用尽次数后仍失败才返回 None
    #[test]
    fn snapshot_is_retried_only_for_bad_length() {
        use std::cell::Cell;
        use std::time::Duration;

        let calls = Cell::new(0u32);
        let flaky = || {
            calls.set(calls.get() + 1);
            if calls.get() < 4 {
                Err(ERROR_BAD_LENGTH)
            } else {
                Ok("snapshot")
            }
        };
        assert_eq!(
            retry_on_bad_length(flaky, 10, Duration::ZERO),
            Some("snapshot")
        );
        assert_eq!(calls.get(), 4);

        let other = Cell::new(0u32);
        let denied = || -> Result<(), u32> {
            other.set(other.get() + 1);
            Err(5)
        };
        assert_eq!(retry_on_bad_length(denied, 10, Duration::ZERO), None);
        assert_eq!(other.get(), 1, "不是 ERROR_BAD_LENGTH 不得重试");

        let always = Cell::new(0u32);
        let stuck = || -> Result<(), u32> {
            always.set(always.get() + 1);
            Err(ERROR_BAD_LENGTH)
        };
        assert_eq!(retry_on_bad_length(stuck, 10, Duration::ZERO), None);
        assert_eq!(always.get(), 10, "用尽次数后仍失败要照旧失败关闭");
    }

    #[test]
    fn extra_allowlist_entries_are_normalized_and_blank_ones_dropped() {
        let mut with_extra = sources();
        with_extra.extra_allowlist = Some("D:\\Tools\\Lib\\ ; ;;E:\\More".to_string());
        let prefixes = build_prefixes(&with_extra);
        assert!(path_allowed("d:\\tools\\lib\\a.dll", &prefixes));
        assert!(path_allowed("E:\\More\\b.dll", &prefixes));
        assert!(!prefixes.iter().any(|prefix| prefix.is_empty()));
    }

    #[test]
    fn missing_sources_contribute_no_prefixes() {
        assert!(build_prefixes(&PrefixSources::default()).is_empty());
    }

    #[test]
    fn base_lists_compare_sorted_and_report_the_first_difference() {
        let sorted = sorted_bases([30usize, 10, 20].into_iter());
        assert_eq!(sorted, vec![10, 20, 30]);
        assert_eq!(first_difference(&[1, 2, 3], &[1, 9, 3]), "#1: 0x2 vs 0x9");
        assert_eq!(first_difference(&[1, 2], &[1, 2, 3]), "长度不同 2 vs 3");
        assert_eq!(first_difference(&[], &[]), "长度不同 0 vs 0");
    }

    /// 只认更新插件写出的安装包名：前缀、版本段与后缀都要对上
    #[test]
    fn own_updater_installer_is_recognized_by_its_exact_shape() {
        assert!(is_own_updater_installer("bakagame-0.2.0-installer.exe"));
        assert!(is_own_updater_installer("bakagame-12.10.3-installer.exe"));

        assert!(!is_own_updater_installer("bakagame--installer.exe"));
        assert!(!is_own_updater_installer("bakagame-x64dbg-installer.exe"));
        assert!(!is_own_updater_installer("bakagame-.1-installer.exe"));
        assert!(!is_own_updater_installer("bakagame_0.2.0_x64-setup.exe"));
        assert!(!is_own_updater_installer(
            "evil-bakagame-0.2.0-installer.exe"
        ));
        assert!(!is_own_updater_installer(
            "bakagame-0.2.0-installer.exe.exe"
        ));
        assert!(!is_own_updater_installer("x64dbg.exe"));
    }
}
