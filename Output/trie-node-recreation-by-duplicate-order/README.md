# 実験の再現方法

Windows 上の .NET Framework 4.8、WebView2 Runtime、および JsSandbox.exe を使用します。

```bat
JsSandbox.exe Source/Experiment.js Results/Result.json --timeout-seconds 57 --memory-mib 1024 --max-output-bytes 1048576
```

Source/Experiment.js は、実際に計測した検証コードです。
Results/Result.json に実行環境・乱数シード・正解確認・生の測定値、Results/measurements.csv に集計用の行を保存しています。
Results/Execution.json に実行条件と終了コードがあります。
