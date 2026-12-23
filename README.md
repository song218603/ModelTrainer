# ModelTrainer · 多卡并行训练

**[打开交互式演示](https://song218603.github.io/ModelTrainer/)**

通过 8 行 × 8 列的 GPU 矩阵学习数据并行、张量并行和 Ring All-Reduce。直接在浏览器中使用，不需要本地服务。

## 第一次实验

1. 选中 GPU 10。格子里的数字是全局 Rank。每行对应一个节点，每列对应一个 Local Rank，从 0 开始。
2. 选择数据并行 DP。同列的 8 张卡持有相同的模型分片，处理不同的样本。观察 GPU 02 → GPU 10 → GPU 26。
3. 切换到张量并行 TP。同一行的卡共同计算一层。观察 GPU 09 → GPU 10 → GPU 11。这里用行并行线性层的输出归约举例。
4. 点步号暂停，查看当前接收分块的数值计算。点「跟随分块」沿当前发送分块走到下一张卡。前 7 步累加，后 7 步转发完整结果。点击任意一张卡可以换观察位置。

![二维矩阵和分步通信演示](docs/communication.png)

每卡的输入为 256 MiB，均分成 8 个 32 MiB 分块。每卡每轮发送和接收各 448 MiB。每步用 2 秒展示，环的排列和互连是教学示例。全局编号不决定真实集群的通信顺序。示例中同一分块的一个元素在各卡上的初值按环内顺序取 1 到 8，求和为 36。

设备状态与通信演示分别计时，负载和设备指标为独立的模拟数据。本项目不执行训练，也不预测网络延迟或真实吞吐。

## 开发与发布

使用 Node.js 24 和 pnpm，执行 `pnpm install --frozen-lockfile`、`pnpm test`、`pnpm build`。构建会生成相同的两个独立网页，均可离线打开。

- `docs/index.html` 随源码提交至 main，由 GitHub Pages 从 /docs 发布。
- `dist/ModelTrainer.html` 用于本地离线查看。

修改代码后重新构建并提交更新的 `docs/index.html`。分组与数据流在 `src/ring.ts`，矩阵和环形传输示意图在 `src/matrix.ts`，设备负载在 `src/simulation.ts`。
