import { Router } from 'express';
import {
  createTask,
  deleteTask,
  getActivityLogs,
  getTasks,
  updateTaskDates,
  updateTaskOwner,
  updateTaskReview,
  updateTaskStatus,
} from '../controllers/taskController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';
import { requireRoles } from '../middleware/roleMiddleware.js';
import { ROLES } from '../utils/permissions.js';

const router = Router();

router.use(authenticateToken);

router.get(
  '/tasks',
  requireRoles(ROLES.STUDENT, ROLES.OWNER, ROLES.MENTOR),
  getTasks
);

router.post(
  '/tasks',
  requireRoles(ROLES.OWNER),
  createTask
);

router.patch(
  '/tasks/:id/dates',
  requireRoles(ROLES.OWNER),
  updateTaskDates
);

router.delete(
  '/tasks/:id',
  requireRoles(ROLES.OWNER),
  deleteTask
);

router.patch(
  '/tasks/:id/status',
  requireRoles(ROLES.STUDENT, ROLES.OWNER),
  updateTaskStatus
);

router.patch(
  '/tasks/:id/owner',
  requireRoles(ROLES.OWNER),
  updateTaskOwner
);

router.patch(
  '/tasks/:id/review',
  requireRoles(ROLES.OWNER),
  updateTaskReview
);

router.get(
  '/activity',
  requireRoles(ROLES.STUDENT, ROLES.OWNER, ROLES.MENTOR),
  getActivityLogs
);

export default router;
