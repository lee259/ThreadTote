use agent_migration_desktop::migration::{self, Roots, Selection};
use clap::{Args, Parser, Subcommand};
use serde_json::Value;
use std::{io, path::PathBuf, process::ExitCode};

#[derive(Parser)]
#[command(
    name = "agent-move",
    version,
    about = "按需迁移 Codex 和 Git 工作区，结果以 JSON 输出"
)]
struct Cli {
    /// 指定 Codex 用户目录，默认使用 CODEX_HOME 或 ~/.codex
    #[arg(long, global = true)]
    codex_home: Option<PathBuf>,
    /// 指定共享 Skill 目录，默认使用 ~/.agents/skills
    #[arg(long, global = true)]
    skills_root: Option<PathBuf>,
    #[command(subcommand)]
    command: Action,
}

#[derive(Subcommand)]
enum Action {
    /// 盘点可选项，不写入任何文件
    Inventory,
    /// 在接收设备生成 age 密钥，输出公钥和私钥文件路径
    Keygen {
        #[arg(long)]
        identity: PathBuf,
    },
    /// 预览选中的内容，加 --apply 才保存迁移包
    Export {
        #[command(flatten)]
        selection: Pick,
        #[arg(long, requires = "output")]
        apply: bool,
        /// 使用接收设备公钥加密迁移包
        #[arg(long, requires = "apply")]
        recipient: Option<String>,
        #[arg(long, requires = "apply")]
        output: Option<PathBuf>,
    },
    /// 校验并预览恢复，加 --apply 才写入新的恢复目录
    Restore {
        bundle: PathBuf,
        /// 恢复加密包时提供接收设备的私钥
        #[arg(long)]
        identity: Option<PathBuf>,
        #[arg(long)]
        dest: PathBuf,
        #[arg(long)]
        apply: bool,
    },
    /// 预览迁移包中的会话同步，加 --apply PLAN_ID 才写入已有恢复目录
    Sync {
        bundle: PathBuf,
        #[arg(long)]
        identity: Option<PathBuf>,
        #[arg(long)]
        dest: PathBuf,
        #[arg(long, value_name = "PLAN_ID")]
        apply: Option<String>,
        #[arg(long, requires = "apply")]
        codex_bin: Option<PathBuf>,
    },
    /// 用本机 Codex 读取已经恢复的会话历史
    Verify {
        dest: PathBuf,
        /// 可选的 Codex CLI 可执行文件路径，默认从 PATH 查找
        #[arg(long)]
        codex_bin: Option<PathBuf>,
    },
}

#[derive(Args)]
struct Pick {
    /// 指定 Codex 目录下的会话相对路径，可重复
    #[arg(long = "session")]
    sessions: Vec<String>,
    /// 指定 Codex 目录下的单个附件或生成物，可重复
    #[arg(long = "artifact")]
    artifacts: Vec<String>,
    /// 指定共享 Skill 名，可重复
    #[arg(long = "skill")]
    skills: Vec<String>,
    /// 带走 Codex 用户级 AGENTS.md
    #[arg(long)]
    guidance: bool,
    /// 带走这个 Git 工作区以及当前提交可达的历史
    #[arg(long)]
    project: Option<PathBuf>,
    /// 明确选择项目中的未跟踪文件，可重复
    #[arg(long = "project-file", requires = "project")]
    project_files: Vec<String>,
}

impl From<Pick> for Selection {
    fn from(pick: Pick) -> Self {
        Self {
            sessions: pick.sessions,
            artifacts: pick.artifacts,
            skills: pick.skills,
            guidance: pick.guidance,
            project: pick.project,
            project_files: pick.project_files,
        }
    }
}

fn run(cli: Cli) -> migration::Result<Value> {
    let roots = || -> migration::Result<Roots> {
        let home = dirs::home_dir().ok_or("无法定位本机用户目录")?;
        Ok(Roots::new(&home).with_overrides(cli.codex_home, cli.skills_root))
    };
    match cli.command {
        Action::Inventory => migration::inventory(roots()?),
        Action::Keygen { identity } => migration::generate_key(identity),
        Action::Export {
            selection,
            apply: false,
            ..
        } => migration::preview_export(roots()?, selection.into()),
        Action::Export {
            selection,
            recipient,
            output,
            ..
        } => migration::export(
            roots()?,
            selection.into(),
            recipient.as_deref(),
            output.ok_or("缺少导出路径")?,
        ),
        Action::Restore {
            bundle,
            identity,
            dest,
            apply,
        } => migration::restore(bundle, identity, dest, apply),
        Action::Sync {
            bundle,
            identity,
            dest,
            apply,
            codex_bin,
        } => migration::sync_sessions(bundle, identity, dest, apply.as_deref(), codex_bin),
        Action::Verify { dest, codex_bin } => migration::verify_restored_sessions(dest, codex_bin),
    }
}

fn main() -> ExitCode {
    let result = run(Cli::parse()).and_then(|report| {
        let has_errors = |items: &Value| items.as_array().is_some_and(|items| !items.is_empty());
        let partial = has_errors(&report["failed"])
            || has_errors(&report["errors"])
            || has_errors(&report["verification"]["failed"])
            || report["verification_error"].is_string();
        use io::Write;
        let mut stdout = io::stdout().lock();
        serde_json::to_writer_pretty(&mut stdout, &report)?;
        writeln!(stdout)?;
        Ok(if partial {
            ExitCode::from(3)
        } else {
            ExitCode::SUCCESS
        })
    });
    match result {
        Ok(status) => status,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
