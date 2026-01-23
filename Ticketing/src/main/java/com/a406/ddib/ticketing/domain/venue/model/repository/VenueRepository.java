package com.a406.ddib.ticketing.domain.venue.model.repository;

import com.a406.ddib.ticketing.domain.venue.model.entity.Venue;
import org.springframework.data.jpa.repository.JpaRepository;

public interface VenueRepository extends JpaRepository<Venue, Long> {
}
