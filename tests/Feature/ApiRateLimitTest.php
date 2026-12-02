<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * The 'api' limiter on every /api route: 100 requests a minute per student account or per guest
 * address, 300 for staff, so one phone or script cannot flood the server.
 */
class ApiRateLimitTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_student_is_limited_to_100_requests_a_minute(): void
    {
        Sanctum::actingAs(User::factory()->student()->create());

        for ($i = 0; $i < 100; $i++) {
            $this->getJson('/api/student/me')->assertOk();
        }

        $this->getJson('/api/student/me')
            ->assertStatus(429)
            ->assertJson(['message' => 'Too many requests. Please wait a moment and try again.']);
    }

    public function test_a_guest_is_limited_to_100_requests_a_minute_per_address(): void
    {
        Http::fake();

        for ($i = 0; $i < 100; $i++) {
            $this->getJson('/api/weather')->assertOk();
        }

        $this->getJson('/api/weather')->assertStatus(429);
        // Another address has its own allowance.
        $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.2'])->getJson('/api/weather')->assertOk();
    }

    public function test_staff_get_a_larger_allowance_for_map_editing(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        for ($i = 0; $i < 150; $i++) {
            $this->getJson('/api/user')->assertOk();
        }
    }
}
