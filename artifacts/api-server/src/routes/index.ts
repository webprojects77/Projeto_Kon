import { Router, type IRouter } from "express";
import healthRouter from "./health";
import konRouter from "./kon";

const router: IRouter = Router();

router.use(healthRouter);
router.use(konRouter);

export default router;
